import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';
import { verifyAdminToken } from '@/lib/adminAuthServer';

export const runtime = 'nodejs';

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('Authorization');
  return authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;
}

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * GET /api/products/:id
 * Returns a single product document by ID.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const snap = await adminDb.collection('products').doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    return NextResponse.json({ id: snap.id, ...snap.data() }, { status: 200 });
  } catch (err) {
    console.error('Error fetching product:', err);
    return NextResponse.json({ error: 'Failed to fetch product' }, { status: 500 });
  }
}

/**
 * PATCH /api/products/:id
 * Admin-only partial product update.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const isAuthorized = await verifyAdminToken(extractBearerToken(req));
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 401 });
    }

    const { id } = await params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const docRef = adminDb.collection('products').doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string' && body.name.trim()) {
      patch['name'] = body.name.trim();
      patch['slug'] = generateSlug(body.name);
    }
    if (body.price !== undefined) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        return NextResponse.json({ error: 'Invalid price value' }, { status: 400 });
      }
      patch['price'] = price;
    }
    if (body.stock !== undefined) {
      const stock = Math.floor(Number(body.stock));
      if (!Number.isFinite(stock) || stock < 0) {
        return NextResponse.json({ error: 'Invalid stock value' }, { status: 400 });
      }
      patch['stock'] = stock;
    }
    if (body.wholesalePrice !== undefined) {
      patch['wholesalePrice'] = body.wholesalePrice === null || body.wholesalePrice === '' ? null : Number(body.wholesalePrice);
    }
    if (body.minWholesaleQty !== undefined) {
      patch['minWholesaleQty'] = body.minWholesaleQty === null || body.minWholesaleQty === '' ? null : Math.floor(Number(body.minWholesaleQty));
    }
    if (typeof body.category === 'string') patch['category'] = body.category.trim();
    if (typeof body.description === 'string') patch['description'] = body.description.trim();
    if (typeof body.imageUrl === 'string' && body.imageUrl.trim()) patch['imageUrl'] = body.imageUrl.trim();
    if (body.wholesaleImageUrl !== undefined) {
      patch['wholesaleImageUrl'] = typeof body.wholesaleImageUrl === 'string' && body.wholesaleImageUrl.trim() ? body.wholesaleImageUrl.trim() : null;
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    patch['updatedAt'] = FieldValue.serverTimestamp();
    await docRef.update(patch);

    return NextResponse.json({ message: 'Product updated successfully', id }, { status: 200 });
  } catch (err) {
    console.error('Error updating product:', err);
    return NextResponse.json({ error: 'Failed to update product' }, { status: 500 });
  }
}

/**
 * DELETE /api/products/:id
 * Admin-only product deletion.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const isAuthorized = await verifyAdminToken(extractBearerToken(req));
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 401 });
    }

    const { id } = await params;
    const docRef = adminDb.collection('products').doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    await docRef.delete();
    return NextResponse.json({ message: 'Product deleted successfully', id }, { status: 200 });
  } catch (err) {
    console.error('Error deleting product:', err);
    return NextResponse.json({ error: 'Failed to delete product' }, { status: 500 });
  }
}
