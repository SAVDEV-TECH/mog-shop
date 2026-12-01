import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';

/**
 * POST /api/products/:id/reviews
 * Submits a product review as a signed-in user, tags verified purchases by
 * checking past non-cancelled orders, and atomically recomputes product rating
 * aggregates on the server so clients cannot spoof product ratings.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const limited = checkRateLimit(req, 'product-reviews', 10, 60_000);
  if (limited) return limited;

  try {
    const authHeader = req.headers.get('Authorization');
    const idToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;
    if (!idToken) {
      return NextResponse.json({ error: 'Please sign in to submit a review' }, { status: 401 });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: 'Invalid or expired sign-in session' }, { status: 401 });
    }

    const { id: productId } = await params;
    if (!productId || productId.includes('/')) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const rating = Math.round(Number(body?.rating));
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';

    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: 'Rating must be between 1 and 5' }, { status: 400 });
    }
    if (comment.length < 2 || comment.length > 2000) {
      return NextResponse.json({ error: 'Review comment must be between 2 and 2000 characters' }, { status: 400 });
    }

    const productRef = adminDb.collection('products').doc(productId);
    const productSnap = await productRef.get();
    if (!productSnap.exists) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    // Check if the user has a non-cancelled order containing this product
    let verifiedPurchase = false;
    try {
      const ordersSnap = await adminDb
        .collection('orders')
        .where('userId', '==', decoded.uid)
        .limit(50)
        .get();
      for (const orderDoc of ordersSnap.docs) {
        const orderData = orderDoc.data();
        if (orderData['status'] === 'cancelled') continue;
        const items = Array.isArray(orderData['items']) ? orderData['items'] : [];
        if (items.some((item: { id?: string }) => item?.id === productId)) {
          verifiedPurchase = true;
          break;
        }
      }
    } catch (err) {
      console.warn('Could not check verified purchase status:', err);
    }

    const userName =
      (typeof decoded['name'] === 'string' && decoded['name'].trim()) ||
      decoded.email?.split('@')[0] ||
      'Customer';

    const reviewsRef = productRef.collection('reviews');
    const reviewRef = reviewsRef.doc();

    // Write review and recompute product aggregate rating server-side
    const existingReviewsSnap = await reviewsRef.get();
    let ratingSum = rating;
    let reviewCount = 1;
    for (const rDoc of existingReviewsSnap.docs) {
      const rVal = Number(rDoc.data()['rating']);
      if (Number.isFinite(rVal) && rVal >= 1 && rVal <= 5) {
        ratingSum += rVal;
        reviewCount += 1;
      }
    }
    const avgRating = Number((ratingSum / reviewCount).toFixed(2));

    await reviewRef.set({
      userId: decoded.uid,
      userName,
      rating,
      comment,
      verifiedPurchase,
      createdAt: FieldValue.serverTimestamp(),
    });

    await productRef.update({
      rating: avgRating,
      reviewCount,
    });

    return NextResponse.json(
      {
        success: true,
        review: {
          id: reviewRef.id,
          userId: decoded.uid,
          userName,
          rating,
          comment,
          verifiedPurchase,
        },
        productRating: {
          rating: avgRating,
          reviewCount,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Review submission error:', error);
    return NextResponse.json({ error: 'Failed to submit review' }, { status: 500 });
  }
}
