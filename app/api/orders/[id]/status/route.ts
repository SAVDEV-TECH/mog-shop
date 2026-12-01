import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminToken } from '@/lib/adminAuthServer';
import { OrderError, updateOrderStatusByAdmin } from '@/lib/orders';
import { scheduleOrderStatusEmail } from '@/lib/orderNotifications';

export const runtime = 'nodejs';

/**
 * PATCH /api/orders/:id/status
 * Admin-only status update endpoint. Restores product stock if transitioning
 * to 'cancelled' and sends a customer email notification.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authHeader = req.headers.get('Authorization');
    const idToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : null;
    const isAuthorized = await verifyAdminToken(idToken);
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 401 });
    }

    const { id } = await params;
    const body = await req.json().catch(() => null);
    const status = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : '';
    if (!status) {
      return NextResponse.json({ error: 'Order status is required' }, { status: 400 });
    }

    const updated = await updateOrderStatusByAdmin(id, status);

    if (updated.previousStatus !== updated.status && updated.customerEmail) {
      scheduleOrderStatusEmail({
        orderId: updated.id,
        customerEmail: updated.customerEmail,
        customerName: updated.customerName,
        status: updated.status,
        total: updated.total,
      });
    }

    return NextResponse.json({
      success: true,
      order: {
        id: updated.id,
        previousStatus: updated.previousStatus,
        status: updated.status,
      },
    });
  } catch (error) {
    if (error instanceof OrderError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Order status update error:', error);
    return NextResponse.json({ error: 'Failed to update order status' }, { status: 500 });
  }
}
