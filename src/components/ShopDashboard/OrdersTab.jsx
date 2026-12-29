import React, { useState } from 'react';
import { useOrderAlarm } from '../../utils/orderAlarm.js';
import { cdnImage } from '../../utils/cloudinaryUrl.js';
import OrderChatDrawer from '../Chat/OrderChatDrawer.jsx';
import SubstitutePickerModal from './SubstitutePickerModal.jsx';
import ChatIcon from '../../ui/ChatIcon.jsx';
import { shopFetch } from '../../utils/api.js';
import { useToast } from '../../ui/DialogProvider.jsx';
import { buildShopToCustomerWhatsApp, openWhatsAppChat } from '../../utils/whatsappShare.js';
import { sendBillToCustomerWhatsApp, downloadReceiptPdf } from '../../utils/billReceiptGenerator.js';

const formatArrivedAgo = (isoDate) => {
  if (!isoDate) return '';
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins === 1) return '1 min ago';
  return `${diffMins}m ago`;
};

export default function OrdersTab({ orders, updateOrderStatus, markOrderPaid, shopData, refreshOrders, alarmState = null }) {
  const toast = useToast();
  const [showPastOrders, setShowPastOrders] = useState(false);
  const [pricingTarget, setPricingTarget] = useState(null); // { orderId, itemIndex, priceInput }
  const [isSavingPrice, setIsSavingPrice] = useState(false);
  const [khataLoadingId, setKhataLoadingId] = useState(null);
  const [deliveryOtpInputs, setDeliveryOtpInputs] = useState({});
  const [isVerifyingOtp, setIsVerifyingOtp] = useState({});
  const [riders, setRiders] = useState(() => (shopData?.deliveryPartners || []).filter(r => r.isActive !== false));
  const [assigningRiderId, setAssigningRiderId] = useState({});

  React.useEffect(() => {
    if (!shopData?._id || !shopData?.canUseDeliveryStaff) {
      setRiders([]);
      return;
    }
    let cancelled = false;
    shopFetch(shopData, `/shops/${shopData._id}/riders?t=${Date.now()}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!cancelled && data && Array.isArray(data.riders)) {
          setRiders(data.riders.filter(r => r.isActive !== false));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [shopData?._id, shopData?.canUseDeliveryStaff]);

  const handleAssignRider = async (orderId, riderId) => {
    setAssigningRiderId(prev => ({ ...prev, [orderId]: true }));
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/assign-rider`, {
        method: 'POST',
        body: JSON.stringify({ riderId: riderId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast(riderId ? '🛵 Delivery boy assigned!' : 'Rider unassigned', 'success');
        if (refreshOrders) refreshOrders();
      } else {
        toast(data.error || 'Failed to assign rider', 'error');
      }
    } catch {
      toast('Network error assigning rider', 'error');
    } finally {
      setAssigningRiderId(prev => ({ ...prev, [orderId]: false }));
    }
  };

  const handleVerifyDeliveryOtp = async (orderId) => {
    const otp = (deliveryOtpInputs[orderId] || '').trim();
    if (!otp || otp.length < 4) {
      toast('Please enter 4-digit Delivery OTP from customer', 'error');
      return;
    }
    setIsVerifyingOtp(prev => ({ ...prev, [orderId]: true }));
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/verify-delivery-otp`, {
        method: 'POST',
        body: JSON.stringify({ otp }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast('🎉 Delivery Handover Verified & Completed!', 'success');
        setDeliveryOtpInputs(prev => ({ ...prev, [orderId]: '' }));
        if (refreshOrders) refreshOrders();
      } else {
        toast(data.error || 'Incorrect Delivery OTP', 'error');
      }
    } catch {
      toast('Network error during OTP verification', 'error');
    } finally {
      setIsVerifyingOtp(prev => ({ ...prev, [orderId]: false }));
    }
  };

  const handleSendKhataRequest = async (orderId) => {
    setKhataLoadingId(orderId);
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/khata-request`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast('📒 Khata billing request sent to customer!', 'success');
        if (refreshOrders) refreshOrders();
      } else {
        toast(data.error || 'Could not send Khata request', 'error');
      }
    } catch (e) {
      toast('Network error. Cannot reach server.', 'error');
    } finally {
      setKhataLoadingId(null);
    }
  };

  const handleCancelKhataRequest = async (orderId) => {
    setKhataLoadingId(orderId);
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/khata-cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast('Khata request cancelled', 'info');
        if (refreshOrders) refreshOrders();
      } else {
        toast(data.error || 'Could not cancel Khata request', 'error');
      }
    } catch (e) {
      toast('Network error. Cannot reach server.', 'error');
    } finally {
      setKhataLoadingId(null);
    }
  };

  const handleSaveCustomPrice = async (orderId, itemIndex) => {
    const val = Number(pricingTarget?.priceInput);
    if (!Number.isFinite(val) || val < 0) {
      toast('Please enter a valid price (₹)', 'error');
      return;
    }
    setIsSavingPrice(true);
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/price-custom-item`, {
        method: 'PATCH',
        body: JSON.stringify({ itemIndex, price: val }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not update price', 'error');
      } else {
        toast(`Price set to ₹${val}/unit! Customer notified 📝`);
        setPricingTarget(null);
        if (refreshOrders) refreshOrders();
      }
    } catch (err) {
      toast('Network error while setting price', 'error');
    }
    setIsSavingPrice(false);
  };
  const [activeChatOrder, setActiveChatOrder] = useState(null);
  const [substituteTarget, setSubstituteTarget] = useState(null); // { order, itemIndex }


  // Split orders into Active and Past based on their status. Active orders are
  // sorted so customers physically waiting at the counter float to the very top,
  // followed by urgent pickups, and finally chronological order.
  const activeOrders = orders
    .filter(o => !o.status?.includes('✅') && !o.status?.includes('❌'))
    .sort((a, b) => {
      // 📍 1. Customer physically arrived at counter takes absolute top priority
      const aArr = a.customerArrivedAt ? 0 : 1;
      const bArr = b.customerArrivedAt ? 0 : 1;
      if (aArr !== bArr) return aArr - bArr;

      // ⚡ 2. Urgent orders next
      const au = a.isUrgent ? 0 : 1;
      const bu = b.isUrgent ? 0 : 1;
      if (au !== bu) return au - bu;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  const pastOrders = orders.filter(o => o.status?.includes('✅') || o.status?.includes('❌'));

  // 🚨 ALARM: ring while any order is still Pending (shop hasn't accepted/rejected).
  // Stops the instant every pending order gets Accept or Cancel.
  const pendingOrders = activeOrders.filter(o => o.status === 'Pending');
  const pendingCount = pendingOrders.length;
  const localAlarm = useOrderAlarm(!alarmState && pendingCount > 0);
  const { muted, setMuted, needsUnlock, unlock } = alarmState || localAlarm;

  const orderCardProps = {
    toast,
    shopData,
    updateOrderStatus,
    markOrderPaid,
    setActiveChatOrder,
    setSubstituteTarget,
    pricingTarget,
    setPricingTarget,
    isSavingPrice,
    handleSaveCustomPrice,
    khataLoadingId,
    handleSendKhataRequest,
    handleCancelKhataRequest,
    deliveryOtpInputs,
    setDeliveryOtpInputs,
    isVerifyingOtp,
    handleVerifyDeliveryOtp,
    riders,
    assigningRiderId,
    handleAssignRider,
  };

  return (
    <div>
      {/* 🚨 ALARM BANNER — sticks at top while there are unaccepted orders */}
      {pendingCount > 0 && (
        <div style={{
          position: 'sticky', top: 0, zIndex: 50, marginBottom: '15px',
          background: 'linear-gradient(90deg, #ef4444, #dc2626)', color: '#fff',
          padding: '14px 16px', borderRadius: '12px',
          boxShadow: '0 10px 25px rgba(239, 68, 68, 0.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
          animation: 'alarmPulse 1.2s ease-in-out infinite',
        }}>
          <style>{`@keyframes alarmPulse { 0%, 100% { box-shadow: 0 10px 25px rgba(239, 68, 68, 0.35); } 50% { box-shadow: 0 10px 35px rgba(239, 68, 68, 0.7); } }`}</style>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <span style={{ fontSize: '1.4rem' }}>🚨</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 900, fontSize: '0.95rem' }}>
                {pendingCount} new order{pendingCount > 1 ? 's' : ''} waiting
              </div>
              <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>Tap Accept or Cancel to silence</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
            {needsUnlock && !muted && (
              <button
                onClick={unlock}
                style={{ background: '#fff', color: '#dc2626', border: 'none', padding: '8px 12px', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                🔔 Enable sound
              </button>
            )}
            <button
              onClick={() => setMuted(!muted)}
              style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', border: '1px solid rgba(255,255,255,0.4)', padding: '8px 12px', borderRadius: '8px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              {muted ? '🔈 Unmute' : '🔇 Mute'}
            </button>
          </div>
        </div>
      )}

      {/* 🔓 AUDIO UNLOCK & TEST BANNER (Shown when no orders) */}
      {pendingCount === 0 && !muted && (
        <div style={{
          backgroundColor: needsUnlock ? '#fef9c3' : '#f0fdf4', border: needsUnlock ? '1px solid #fde68a' : '1px solid #bbf7d0', color: needsUnlock ? '#854d0e' : '#166534',
          padding: '12px 16px', borderRadius: '12px', marginBottom: '15px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '1.2rem' }}>{needsUnlock ? '🔇' : '🔊'}</span>
            <div>
              <div style={{ fontWeight: 'bold', fontSize: '0.95rem' }}>
                {needsUnlock ? 'Alarms are muted by your browser' : 'Audio Alarm is active'}
              </div>
              <div style={{ fontSize: '0.8rem' }}>
                {needsUnlock ? 'Tap to unlock so you hear new orders.' : 'You will hear a chime when an order arrives.'}
              </div>
            </div>
          </div>
          <button
            onClick={unlock}
            style={{ background: needsUnlock ? '#ca8a04' : '#16a34a', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap' }}
          >
            {needsUnlock ? '🔊 Enable Alarms' : '🎵 Test Alarm'}
          </button>
        </div>
      )}

      {/* 🚀 ACTIVE ORDERS */}
      <h3 style={{ color: '#0f172a', fontSize: '1.2rem', marginBottom: '15px', display: 'flex', justifyContent: 'space-between' }}>
        Live Orders <span>{activeOrders.length}</span>
      </h3>

      {activeOrders.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', backgroundColor: 'white', borderRadius: '16px', border: '1px dashed #cbd5e1', color: '#94a3b8', marginBottom: '30px' }}>
          <div style={{ fontSize: '2rem', marginBottom: '10px' }}>☕</div>
          <div style={{ fontWeight: 'bold', color: '#475569' }}>No active orders</div>
          <div style={{ fontSize: '0.85rem' }}>Waiting for customers to place an order...</div>
        </div>
      ) : (
        <div style={{ marginBottom: '30px' }}>
          {activeOrders.map(order => <OrderCard key={order._id} order={order} isActive={true} {...orderCardProps} />)}
        </div>
      )}

      {/* 📜 PAST ORDERS (COLLAPSIBLE) */}
      <div
        onClick={() => setShowPastOrders(!showPastOrders)}
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', backgroundColor: 'white', padding: '15px 20px', borderRadius: '12px', boxShadow: '0 2px 5px rgba(0,0,0,0.02)', border: '1px solid #e2e8f0', marginBottom: '15px' }}
      >
        <h3 style={{ color: '#334155', fontSize: '1.1rem', margin: 0 }}>📜 Past Orders ({pastOrders.length})</h3>
        <span style={{ fontSize: '1.2rem', transform: showPastOrders ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.3s' }}>
          🔽
        </span>
      </div>

      {showPastOrders && (
        <div style={{ animation: 'fadeIn 0.3s ease-in-out' }}>
          <style>{`@keyframes fadeIn { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: translateY(0); } }`}</style>
          {pastOrders.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '20px', color: '#94a3b8' }}>No completed orders yet.</div>
          ) : (
            pastOrders.map(order => <OrderCard key={order._id} order={order} isActive={false} {...orderCardProps} />)
          )}
        </div>
      )}

      {/* 🔄 SUBSTITUTE & ADD ITEM PICKER MODAL */}
      {substituteTarget && (
        <SubstitutePickerModal
          open={Boolean(substituteTarget)}
          order={substituteTarget.order}
          itemIndex={substituteTarget.itemIndex}
          mode={substituteTarget.mode || 'swap'}
          shopData={shopData}
          onClose={() => setSubstituteTarget(null)}
          onItemAdded={(updated) => {
            setSubstituteTarget(null);
            if (refreshOrders) refreshOrders();
            if (updated) setActiveChatOrder(updated);
          }}
          onProposalSent={(msg) => {
            setSubstituteTarget(null);
            if (refreshOrders) refreshOrders();
            // Automatically open chat drawer so shopkeeper sees proposal
            setActiveChatOrder(substituteTarget.order);
          }}
        />
      )}

      {/* 💬 IN-APP WHATSAPP-STYLE CHAT DRAWER */}
      {activeChatOrder && (
        <OrderChatDrawer
          orderId={activeChatOrder._id}
          role="shop"
          sessionShop={shopData}
          orderData={activeChatOrder}
          onClose={() => setActiveChatOrder(null)}
          onOrderUpdated={(updated) => {
            if (refreshOrders) refreshOrders();
            setActiveChatOrder(prev => (prev && prev._id === updated?._id ? { ...prev, ...updated } : null));
          }}
        />
      )}
    </div>
  );
}

// Hoisted outside OrdersTab so typing in OTP / price inputs never unmounts the card or dismisses the mobile keyboard.
function OrderCard({
  order,
  isActive,
  toast,
  shopData,
  updateOrderStatus,
  markOrderPaid,
  setActiveChatOrder,
  setSubstituteTarget,
  pricingTarget,
  setPricingTarget,
  isSavingPrice,
  handleSaveCustomPrice,
  khataLoadingId,
  handleSendKhataRequest,
  handleCancelKhataRequest,
  deliveryOtpInputs,
  setDeliveryOtpInputs,
  isVerifyingOtp,
  handleVerifyDeliveryOtp,
  riders = [],
  assigningRiderId = {},
  handleAssignRider,
}) {
    // Safely extract customer info
    const customerName = order.userId?.name || order.customerName || "Customer";
    const customerPhone = order.userId?.phone || order.customerPhone || "No phone";
    const customerAddress = order.userId?.address || "No address provided";

    // Payment state matrix:
    //   POP + Unpaid              → "✋ Collect at Pickup"
    //   POP + Paid (after pickup) → "💵 Paid in Person"
    //   UPI + PendingVerification → "⏳ Awaiting UPI Confirmation" (shop confirms)
    //   UPI + Paid                → "💳 UPI Received"
    const isPaid = order.paymentStatus === 'Paid' || order.paymentStatus === 'Success';
    const isUpiPending = order.paymentMethod === 'UPI' && order.paymentStatus === 'PendingVerification';
    let payBadge = { label: '✋ Collect at Pickup', bg: '#ffedd5', fg: '#c2410c', border: '#fed7aa' };
    if (order.paymentMethod === 'KHATA') {
      const paidUpfront = Number(order.paidAmount) || 0;
      const khataAmt = order.khataAmount != null
        ? Number(order.khataAmount)
        : Math.max(0, (Number(order.totalAmount) || 0) - paidUpfront);
      if (isPaid) {
        payBadge = { label: '✅ Khata Settled', bg: '#d1fae5', fg: '#059669', border: '#a7f3d0' };
      } else if (paidUpfront > 0) {
        payBadge = { label: `⚖️ Split: ₹${paidUpfront} Paid / ₹${khataAmt} Khata`, bg: '#fef3c7', fg: '#92400e', border: '#fde68a' };
      } else {
        payBadge = { label: `📒 Khata Due (₹${khataAmt})`, bg: '#fef3c7', fg: '#92400e', border: '#fde68a' };
      }
    } else if (order.khataRequest?.status === 'pending') {
      payBadge = { label: '⏳ Khata Requested', bg: '#fef9c3', fg: '#854d0e', border: '#fde68a' };
    } else if (order.khataRequest?.status === 'declined') {
      payBadge = { label: '❌ Khata Declined', bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' };
    }
    const isDelivery = order.fulfillmentType === 'DELIVERY';
    if (order.paymentMethod === 'POP' && !isPaid) {
      payBadge = { label: isDelivery ? '💵 Cash on Delivery' : '✋ Collect at Pickup', bg: '#ffedd5', fg: '#c2410c', border: '#fed7aa' };
    } else if (isPaid && order.paymentMethod === 'UPI') payBadge = { label: order.upiTransactionId ? `💳 UPI (${order.upiTransactionId})` : '💳 UPI Received', bg: '#d1fae5', fg: '#059669', border: '#a7f3d0' };
    else if (isPaid) payBadge = { label: '💵 Paid in Person', bg: '#d1fae5', fg: '#059669', border: '#a7f3d0' };
    else if (isUpiPending) payBadge = { label: order.upiTransactionId ? `⏳ UPI Ref: ${order.upiTransactionId}` : '⏳ Awaiting UPI', bg: '#fef9c3', fg: '#854d0e', border: '#fde68a' };

    // 🕒 Pickup time (set by customer at checkout)
    const isUrgent = Boolean(order.isUrgent);
    const isArrived = Boolean(order.customerArrivedAt) && isActive;
    const isReadyForPickup = /ready|collect|arrived/i.test(order.status || '') || isArrived;
    const shortId = (order._id || '').slice(-5).toUpperCase();
    const pickupAt = order.pickupTime ? new Date(order.pickupTime) : null;
    const pickupValid = pickupAt && !Number.isNaN(pickupAt.getTime());
    const pickupClock = pickupValid ? pickupAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;

    return (
      <div style={{
        backgroundColor: 'white',
        padding: '20px',
        borderRadius: '16px',
        boxShadow: isArrived ? '0 8px 24px rgba(245, 158, 11, 0.22)' : '0 4px 15px rgba(0,0,0,0.05)',
        border: isArrived ? '2.5px solid #f59e0b' : (isUrgent && isActive ? '2px solid #ef4444' : isActive ? '2px solid #10b981' : '1px solid #e2e8f0'),
        marginBottom: '15px',
        position: 'relative'
      }}>

        {/* 📍 CUSTOMER AT COUNTER BANNER */}
        {isArrived && (
          <div style={{
            background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
            color: '#fff',
            padding: '11px 14px',
            borderRadius: '12px',
            fontWeight: 900,
            fontSize: '0.92rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '12px',
            boxShadow: '0 6px 16px rgba(217, 119, 6, 0.32)',
            border: '1px solid #fbbf24',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '1.3rem' }}>📍</span>
              <div>
                <div style={{ fontSize: '0.92rem', letterSpacing: '0.3px', textTransform: 'uppercase' }}>
                  Customer Waiting at Counter
                </div>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, opacity: 0.95, marginTop: '2px' }}>
                  Pickup Token: <span style={{ background: '#fff', color: '#b45309', padding: '2px 8px', borderRadius: '6px', fontWeight: 900, fontSize: '0.95rem' }}>#{shortId}</span>
                </div>
              </div>
            </div>
            <span style={{ background: 'rgba(0,0,0,0.22)', padding: '4px 8px', borderRadius: '6px', fontSize: '0.74rem', fontWeight: 800 }}>
              {formatArrivedAgo(order.customerArrivedAt)}
            </span>
          </div>
        )}

        {/* 🚨 URGENT banner — only for active urgent orders (when not arrived) */}
        {!isArrived && isUrgent && isActive && (
          <div style={{ background: 'linear-gradient(90deg, #ef4444, #dc2626)', color: '#fff', padding: '10px 12px', borderRadius: '10px', fontWeight: 900, fontSize: '0.9rem', letterSpacing: '0.5px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', boxShadow: '0 6px 16px rgba(239, 68, 68, 0.25)' }}>
            <span>⚡ URGENT — Customer wants this ASAP</span>
            <span style={{ background: 'rgba(255,255,255,0.2)', padding: '3px 8px', borderRadius: '6px', fontSize: '0.75rem' }}>~15 min</span>
          </div>
        )}

        {/* 💬 Unread customer message alert banner */}
        {Number(order.unreadCountShop) > 0 && (
          <div
            onClick={() => setActiveChatOrder(order)}
            role="button"
            tabIndex={0}
            style={{
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              color: '#fff',
              padding: '10px 14px',
              borderRadius: '10px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.28)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ChatIcon size={18} color="#ffffff" />
              <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>
                New message from customer! ({order.unreadCountShop})
              </div>
            </div>
            <span style={{ background: '#ffffff', color: '#047857', padding: '3px 9px', borderRadius: '6px', fontSize: '0.74rem', fontWeight: 900 }}>
              Reply Now ›
            </span>
          </div>
        )}

        {/* Header: Order ID & Status */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #f1f5f9', paddingBottom: '12px', marginBottom: '12px' }}>
          <div>
            <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 'bold', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
              <span>ORDER #{order._id.slice(-5).toUpperCase()}</span>
              {order.orderSource === 'POS' ? (
                <span style={{ background: '#059669', color: '#fff', padding: '2px 7px', borderRadius: '6px', fontSize: '0.7rem' }}>⚡ Counter POS</span>
              ) : isDelivery ? (
                <span style={{ background: '#16a34a', color: '#fff', padding: '2px 8px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 900 }}>🛵 HOME DELIVERY</span>
              ) : (
                <span style={{ background: '#0284c7', color: '#fff', padding: '2px 8px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 900 }}>🏃‍♂️ PICKUP</span>
              )}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: '4px' }}>
              {new Date(order.createdAt).toLocaleString()}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              onClick={() => setActiveChatOrder(order)}
              aria-label="Chat with customer"
              style={{
                backgroundColor: '#25d366',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 11px',
                fontWeight: 800,
                fontSize: '0.8rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                boxShadow: '0 2px 6px rgba(37, 211, 102, 0.28)',
              }}
            >
              <ChatIcon size={14} color="#ffffff" />
              <span>Chat</span>
              {Number(order.unreadCountShop) > 0 && (
                <span style={{
                  backgroundColor: '#ef4444',
                  color: '#fff',
                  borderRadius: '999px',
                  padding: '1px 5px',
                  fontSize: '0.65rem',
                  fontWeight: 900
                }}>
                  {order.unreadCountShop}
                </span>
              )}
            </button>
            <div style={{ backgroundColor: isActive ? '#ecfdf5' : '#f1f5f9', color: isActive ? '#059669' : '#475569', padding: '6px 12px', borderRadius: '8px', fontWeight: 'bold', fontSize: '0.85rem' }}>
              {order.status}
            </div>
          </div>
        </div>

        {/* 🕒 Scheduled pickup row — shown when customer picked a specific time */}
        {!isUrgent && pickupClock && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '10px 12px', borderRadius: '10px', marginBottom: '12px' }}>
            <span style={{ fontSize: '1.2rem' }}>🕒</span>
            <div>
              <div style={{ fontSize: '0.7rem', color: '#166534', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase' }}>Customer Pickup</div>
              <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '0.95rem', marginTop: '2px' }}>at {pickupClock}</div>
            </div>
          </div>
        )}

        {/* Customer Details & Chat Button */}
        <div style={{ marginBottom: '15px', backgroundColor: '#f8fafc', padding: '12px', borderRadius: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
          <div>
            <div style={{ fontWeight: '700', color: '#0f172a', marginBottom: '4px' }}>👤 {customerName}</div>
            <div style={{ fontSize: '0.85rem', color: '#475569', marginBottom: '4px' }}>📞 <a href={`tel:${customerPhone}`} style={{ color: '#3b82f6', textDecoration: 'none' }}>{customerPhone}</a></div>
            {!isDelivery && (
              <div style={{ fontSize: '0.85rem', color: '#475569' }}>📍 {customerAddress}</div>
            )}
            {order.userId?.phone && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    sendBillToCustomerWhatsApp(order, shopData, { toast });
                  }}
                  style={{
                    padding: '5px 10px',
                    backgroundColor: '#f0fdf4',
                    color: '#15803d',
                    border: '1px solid #86efac',
                    borderRadius: '8px',
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                  title="Send PDF Bill on WhatsApp"
                >
                  <span>📲</span>
                  <span>WhatsApp PDF</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      toast('Generating PDF bill…', 'info');
                      await downloadReceiptPdf(order, shopData);
                      toast('📄 PDF Bill Downloaded!', 'success');
                    } catch {
                      toast('Could not generate PDF bill', 'error');
                    }
                  }}
                  style={{
                    padding: '5px 8px',
                    backgroundColor: '#eff6ff',
                    color: '#1d4ed8',
                    border: '1px solid #93c5fd',
                    borderRadius: '8px',
                    fontSize: '0.74rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                  }}
                  title="Download Official PDF Bill"
                >
                  <span>📄</span>
                  <span>PDF Bill</span>
                </button>
                {isActive && !isDelivery && (
                  <button
                    type="button"
                    onClick={() => {
                      if (order.status !== 'Ready to Collect 🛍️') {
                        updateOrderStatus(order._id, 'Ready to Collect 🛍️');
                      }
                      const msg = buildShopToCustomerWhatsApp(order, shopData, 'ready');
                      openWhatsAppChat(order.userId.phone, msg);
                    }}
                    style={{
                      padding: '5px 10px',
                      backgroundColor: '#eff6ff',
                      color: '#1d4ed8',
                      border: '1px solid #93c5fd',
                      borderRadius: '8px',
                      fontSize: '0.75rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                    title="Mark order Ready and ping customer on WhatsApp with Pickup Token"
                  >
                    <span>📲</span>
                    <span>Ready Ping on WhatsApp</span>
                  </button>
                )}
                {isActive && isDelivery && order.status !== 'Pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (order.status !== 'Out for Delivery 🛵') {
                        updateOrderStatus(order._id, 'Out for Delivery 🛵');
                      }
                      const msg = buildShopToCustomerWhatsApp(order, shopData, 'out_for_delivery');
                      openWhatsAppChat(order.userId.phone, msg);
                    }}
                    style={{
                      padding: '5px 10px',
                      backgroundColor: '#eff6ff',
                      color: '#1d4ed8',
                      border: '1px solid #93c5fd',
                      borderRadius: '8px',
                      fontSize: '0.75rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                    title="Send Out for Delivery update and OTP reminder on WhatsApp"
                  >
                    <span>🛵</span>
                    <span>Delivery Ping on WhatsApp</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            onClick={() => setActiveChatOrder(order)}
            style={{
              backgroundColor: '#25d366',
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              padding: '8px 12px',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 2px 8px rgba(37, 211, 102, 0.3)',
              flexShrink: 0
            }}
          >
            <ChatIcon size={15} color="#ffffff" />
            <span>Chat</span>
            {Number(order.unreadCountShop) > 0 && (
              <span style={{
                backgroundColor: '#ef4444',
                color: '#fff',
                borderRadius: '999px',
                padding: '1px 6px',
                fontSize: '0.7rem',
                fontWeight: 900
              }}>
                {order.unreadCountShop}
              </span>
            )}
          </button>
        </div>

        {/* 🛵 Delivery Address & Google Maps Navigation for Delivery Partner */}
        {isDelivery && (
          <div style={{ background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '12px', padding: '12px 14px', marginBottom: '15px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '0.84rem', fontWeight: 900, color: '#166534', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>🛵</span> Delivery to Customer Address
              </span>
              <span style={{ fontSize: '0.74rem', background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '6px', fontWeight: 800 }}>
                {order.deliveryAddress?.label || 'Home'}
              </span>
            </div>

            <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#0f172a', lineHeight: 1.4 }}>
              {[order.deliveryAddress?.line1, order.deliveryAddress?.line2].filter(Boolean).join(', ') || 'Address details in order'}
            </div>
            {order.deliveryAddress?.landmark && (
              <div style={{ fontSize: '0.82rem', color: '#334155', marginTop: '3px' }}>
                📍 <strong>Landmark:</strong> {order.deliveryAddress.landmark}
              </div>
            )}
            {order.deliveryAddress?.pincode && (
              <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                Pincode: {order.deliveryAddress.pincode}
              </div>
            )}
            {order.deliveryAddress?.phone && (
              <div style={{ fontSize: '0.8rem', color: '#15803d', fontWeight: 700, marginTop: '2px' }}>
                📞 Receiver: <a href={`tel:${order.deliveryAddress.phone}`} style={{ color: '#15803d', textDecoration: 'none' }}>{order.deliveryAddress.phone}</a>
              </div>
            )}

            {/* 🛵 Assigned Delivery Boy / Rider Selector */}
            {(shopData?.canUseDeliveryStaff || order.assignedRiderName) && (
              <div style={{
                marginTop: '8px',
                padding: '8px 10px',
                borderRadius: '8px',
                backgroundColor: '#ffffff',
                border: '1px solid #bbf7d0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#065f46' }}>
                  {order.assignedRiderName ? (
                    <>
                      🛵 {order.status === 'Delivered ✅' ? 'Delivered by' : 'Rider:'} {order.assignedRiderName}
                      {order.assignedRiderPhone ? ` (${order.assignedRiderPhone})` : ''}
                      {order.status === 'Delivered ✅' && order.paymentMethod === 'POP' && (
                        <span style={{
                          marginLeft: '6px',
                          fontSize: '0.7rem',
                          padding: '2px 6px',
                          borderRadius: '6px',
                          backgroundColor: order.codSettledWithShop ? '#dcfce7' : '#ffedd5',
                          color: order.codSettledWithShop ? '#166534' : '#c2410c',
                        }}>
                          {order.codSettledWithShop ? 'COD Settled ✓' : 'Cash w/ Rider ⏳'}
                        </span>
                      )}
                    </>
                  ) : (
                    <span style={{ color: '#64748b' }}>🛵 No delivery boy assigned yet</span>
                  )}
                </div>

                {isActive && shopData?.canUseDeliveryStaff && riders.length > 0 && (
                  <select
                    disabled={assigningRiderId[order._id]}
                    value={order.assignedRiderId || ''}
                    onChange={(e) => handleAssignRider?.(order._id, e.target.value)}
                    style={{
                      padding: '5px 8px',
                      borderRadius: '6px',
                      border: '1px solid #86efac',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: '#0f172a',
                      backgroundColor: '#f8fafc',
                    }}
                  >
                    <option value="">{riders.length === 1 ? 'Auto-assign on Out for Delivery' : '-- Assign Rider --'}</option>
                    {riders.map((r) => (
                      <option key={r._id} value={r._id}>
                        {r.name} ({r.phone})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  const lat = order.deliveryAddress?.latitude;
                  const lng = order.deliveryAddress?.longitude;
                  let mapUrl = '';
                  if (lat && lng) {
                    mapUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
                  } else {
                    const query = encodeURIComponent([order.deliveryAddress?.line1, order.deliveryAddress?.line2, order.deliveryAddress?.landmark, order.deliveryAddress?.pincode].filter(Boolean).join(', '));
                    mapUrl = `https://www.google.com/maps/search/?api=1&query=${query}`;
                  }
                  window.open(mapUrl, '_blank');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 14px',
                  background: '#16a34a',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '0.82rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(22,163,74,0.25)',
                }}
              >
                🗺️ Open in Google Maps (Direction)
              </button>
              {(order.deliveryAddress?.phone || customerPhone) && (
                <a
                  href={`tel:${order.deliveryAddress?.phone || customerPhone}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '7px 14px',
                    background: '#ffffff',
                    color: '#0f172a',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  📞 Call Customer
                </a>
              )}
            </div>
          </div>
        )}

        {/* Items List */}
        <div style={{ marginBottom: '15px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <h4 style={{ margin: 0, fontSize: '0.9rem', color: '#334155' }}>Items:</h4>
            {isActive && (
              <button
                onClick={() => setSubstituteTarget({ order, itemIndex: null, mode: 'add' })}
                style={{
                  padding: '3px 8px',
                  backgroundColor: '#f0fdf4',
                  color: '#16a34a',
                  border: '1px solid #bbf7d0',
                  borderRadius: '6px',
                  fontSize: '0.73rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
                title="Add extra item to this order"
              >
                <span>➕ Add Extra Item</span>
              </button>
            )}
          </div>
          {order.items && order.items.length > 0 ? (
            order.items.map((item, idx) => {
              if (item.isCombo) {
                let subItems = Array.isArray(item.comboItems) && item.comboItems.length > 0 ? item.comboItems : [];
                if (subItems.length === 0 && item.comboId && shopData?.combos) {
                  const matchedCombo = shopData.combos.find(c => String(c._id) === String(item.comboId));
                  if (matchedCombo && Array.isArray(matchedCombo.productIds)) {
                    subItems = matchedCombo.productIds.filter(p => p && typeof p === 'object');
                  }
                }
                return (
                  <div
                    key={idx}
                    style={{
                      backgroundColor: '#fffbeb',
                      border: '1.5px solid #fde68a',
                      borderRadius: '12px',
                      padding: '12px 14px',
                      marginBottom: '10px',
                      boxShadow: '0 2px 8px rgba(245, 158, 11, 0.08)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '1.4rem', lineHeight: 1 }}>{item.emoji || '🎁'}</span>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontWeight: '800', color: '#92400e', fontSize: '0.95rem' }}>
                              {item.qty}x {item.name}
                            </span>
                            <span style={{ backgroundColor: '#f59e0b', color: '#fff', fontSize: '0.62rem', fontWeight: '900', padding: '2px 6px', borderRadius: '4px' }}>
                              COMBO PACK
                            </span>
                          </div>
                          {item.savings > 0 && (
                            <span style={{ fontSize: '0.72rem', color: '#059669', fontWeight: '700' }}>
                              Promo Discount: ₹{item.savings * item.qty} off
                            </span>
                          )}
                        </div>
                      </div>
                      <span style={{ fontWeight: '900', color: '#b45309', fontSize: '1.05rem' }}>
                        ₹{(item.price || 0) * item.qty}
                      </span>
                    </div>

                    {/* Breakdown list of what shopkeeper must pack */}
                    <div style={{ backgroundColor: '#ffffff', borderRadius: '10px', padding: '10px 12px', border: '1px solid #fef08a' }}>
                      <div style={{ fontSize: '0.72rem', fontWeight: '800', color: '#78350f', textTransform: 'uppercase', marginBottom: '8px', letterSpacing: '0.3px' }}>
                        📦 Pack Together ({subItems.length} items included):
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '8px' }}>
                        {subItems.map((ci, cidx) => (
                          <div key={cidx} style={{ display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: '#f8fafc', padding: '6px 8px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                            <div style={{ width: '36px', height: '36px', borderRadius: '6px', backgroundColor: '#fff', border: '1px solid #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 }}>
                              {ci.image ? (
                                <img src={cdnImage(ci.image, 80)} alt={ci.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                              ) : (
                                <span style={{ fontSize: '16px' }}>📦</span>
                              )}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.8rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {ci.name}
                              </div>
                              <div style={{ fontSize: '0.68rem', color: '#64748b' }}>
                                {ci.qnty ? `${ci.qnty}` : ''} {ci.brand ? `• ${ci.brand}` : ''}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem', color: '#475569', marginBottom: '8px', paddingBottom: '8px', borderBottom: '1px solid #f1f5f9' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {(item.image || item.product?.image) ? (
                      <img src={cdnImage(item.image || item.product?.image, 100)} alt={item.name} style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '6px', backgroundColor: '#f8fafc' }} />
                    ) : (
                      <div style={{ width: '40px', height: '40px', borderRadius: '6px', backgroundColor: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem' }}>📦</div>
                    )}
                    <div>
                      <span style={{ fontWeight: '500', color: '#1e293b' }}>{item.qty}x {item.name}</span>
                      {item.substitutedFrom && (
                        <div style={{ fontSize: '0.7rem', color: '#059669', fontWeight: 800 }}>
                          ✓ Substituted for {item.substitutedFrom}
                        </div>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontWeight: '700', color: (item.isCustomNote && !item.price) ? '#d97706' : '#0f172a' }}>
                      {(item.isCustomNote && !item.price) ? '⚠️ Needs Price (₹0)' : `₹${(item.price || item.sellingPrice || item.mrp || 0) * item.qty}`}
                    </span>
                    {isActive && (item.isCustomNote || String(item.productId || '').startsWith('custom_parchi_note_')) && (
                      pricingTarget && pricingTarget.orderId === order._id && pricingTarget.itemIndex === idx ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#fffbeb', padding: '3px 6px', borderRadius: '8px', border: '1.5px solid #f59e0b' }}>
                          <span style={{ fontWeight: 800, color: '#b45309', fontSize: '0.78rem' }}>₹</span>
                          <input
                            type="number"
                            min="0"
                            placeholder="Unit ₹"
                            value={pricingTarget.priceInput}
                            onChange={(e) => setPricingTarget(prev => ({ ...prev, priceInput: e.target.value }))}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleSaveCustomPrice(order._id, idx); }}
                            style={{ width: '58px', padding: '4px 6px', borderRadius: '5px', border: '1px solid #fcd34d', fontWeight: 800, fontSize: '0.8rem', outline: 'none' }}
                            autoFocus
                          />
                          <button
                            disabled={isSavingPrice}
                            onClick={() => handleSaveCustomPrice(order._id, idx)}
                            style={{ padding: '4px 8px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '5px', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                          >
                            {isSavingPrice ? '…' : 'Save'}
                          </button>
                          <button
                            onClick={() => setPricingTarget(null)}
                            style={{ padding: '4px 6px', backgroundColor: '#f1f5f9', color: '#475569', border: 'none', borderRadius: '5px', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                          >
                            ✕
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setPricingTarget({ orderId: order._id, itemIndex: idx, priceInput: item.price ? String(item.price) : '' })}
                          style={{
                            padding: '4px 9px',
                            backgroundColor: item.price ? '#fef3c7' : '#f59e0b',
                            color: item.price ? '#92400e' : '#ffffff',
                            border: '1px solid #f59e0b',
                            borderRadius: '6px',
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            boxShadow: '0 1px 4px rgba(245, 158, 11, 0.25)'
                          }}
                          title="Set unit price for this custom parchi note"
                        >
                          <span>{item.price ? '✏️ Edit ₹' : '₹ Set Price'}</span>
                        </button>
                      )
                    )}
                    {isActive && (
                      <button
                        onClick={() => setSubstituteTarget({ order, itemIndex: idx, mode: 'swap' })}
                        style={{
                          padding: '4px 8px',
                          backgroundColor: '#eff6ff',
                          color: '#2563eb',
                          border: '1px solid #bfdbfe',
                          borderRadius: '6px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '2px',
                          boxShadow: '0 1px 3px rgba(37, 99, 235, 0.1)'
                        }}
                        title="Suggest substitute item if out of stock"
                      >
                        <ChatIcon size={12} color="#2563eb" />
                        <span>Swap</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontStyle: 'italic' }}>Custom Parchi Order</div>
          )}

          {/* Parchi Image Link */}
          {order.imageUrl && (
            <a href={order.imageUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: '8px', fontSize: '0.85rem', color: '#3b82f6', fontWeight: '600', textDecoration: 'none' }}>
              🖼️ View Original Parchi Image
            </a>
          )}
        </div>

        {/* Total & Payment Status */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '15px', paddingBottom: isActive ? '15px' : '0' }}>
          <div>
            <div style={{ fontSize: '1.3rem', fontWeight: '900', color: '#0f172a' }}>
              ₹{order.totalAmount}
            </div>
            {order.adjustedDelta ? (
              <div style={{ fontSize: '0.74rem', fontWeight: 800, color: order.adjustedDelta > 0 ? '#ea580c' : '#16a34a' }}>
                {order.adjustedDelta > 0 ? `(+₹${order.adjustedDelta} adjusted in chat)` : `(-₹${Math.abs(order.adjustedDelta)} adjusted in chat)`}
              </div>
            ) : null}
          </div>

          {/* 💳 PAYMENT BADGE */}
          <div style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '0.85rem', fontWeight: '800', backgroundColor: payBadge.bg, color: payBadge.fg, border: `1px solid ${payBadge.border}` }}>
            {payBadge.label}
          </div>
        </div>

        {/* UPI confirmation strip — shop sees this for UPI orders the customer
            tapped "I've paid" on but the shop hasn't verified in their UPI app
            yet. One tap confirms receipt and notifies the customer. */}
        {isUpiPending && isActive && (
          <div style={{ marginTop: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '12px' }}>
            <div style={{ fontSize: '0.85rem', color: '#92400e', fontWeight: 800, marginBottom: '6px' }}>
              💸 Customer says they paid ₹{order.totalAmount} via UPI
            </div>
            {order.upiTransactionId && (
              <div style={{
                marginBottom: '8px',
                padding: '7px 10px',
                borderRadius: '8px',
                backgroundColor: '#fef3c7',
                border: '1px dashed #d97706',
                fontSize: '0.82rem',
                color: '#78350f',
                fontWeight: 900,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
              }}>
                <span>UTR / Txn ID: {order.upiTransactionId}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(order.upiTransactionId);
                    toast('UTR copied!', 'success');
                  }}
                  style={{ background: '#fff', border: '1px solid #d97706', color: '#78350f', borderRadius: '6px', padding: '3px 8px', fontSize: '0.72rem', fontWeight: 800, cursor: 'pointer' }}
                >
                  Copy
                </button>
              </div>
            )}
            <div style={{ fontSize: '0.75rem', color: '#92400e', marginBottom: '10px' }}>
              Open your UPI app to match this UTR and confirm the money landed, then tap below.
            </div>
            <button
              onClick={() => markOrderPaid && markOrderPaid(order._id)}
              style={{ width: '100%', padding: '10px', backgroundColor: '#16a34a', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer', fontSize: '0.9rem' }}
            >
              ✅ Yes, I received the UPI payment
            </button>
          </div>
        )}

        {/* 📒 KHATA BILLING CONTROLS FOR SHOPKEEPER (Pickup orders only — not allowed on Home Delivery) */}
        {isActive && !isDelivery && (
          <div style={{ marginTop: '12px' }}>
            {order.paymentMethod === 'KHATA' ? (
              <div style={{ backgroundColor: '#fffbeb', border: '1.5px solid #fde68a', borderRadius: '10px', padding: '11px 13px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '1.25rem' }}>📒</span>
                  <div>
                    <div style={{ fontSize: '0.85rem', color: '#92400e', fontWeight: 800 }}>
                      Billed to Customer Khata
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#b45309', fontWeight: 500 }}>
                      ₹{order.khataAmount || order.totalAmount} added to Store Khata ledger ({isPaid ? '✅ Settled' : '⏳ Payment Pending'})
                    </div>
                  </div>
                </div>
                <span style={{ backgroundColor: isPaid ? '#dcfce7' : '#fef3c7', color: isPaid ? '#15803d' : '#92400e', border: `1px solid ${isPaid ? '#86efac' : '#fde68a'}`, fontSize: '0.72rem', fontWeight: 900, padding: '3px 8px', borderRadius: '6px', flexShrink: 0 }}>
                  {isPaid ? '✅ Settled' : '⏳ Khata Due'}
                </span>
              </div>
            ) : !isPaid && order.khataRequest?.status === 'pending' ? (
              <div style={{ backgroundColor: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '10px', padding: '11px 13px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span style={{ fontSize: '1.25rem' }}>⏳</span>
                  <div>
                    <div style={{ fontSize: '0.84rem', color: '#92400e', fontWeight: 800 }}>
                      Khata Request Sent to Customer
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#b45309', fontWeight: 500 }}>
                      Waiting for customer to accept ₹{order.khataRequest?.amount || order.totalAmount}...
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleCancelKhataRequest(order._id)}
                  disabled={khataLoadingId === order._id}
                  style={{ padding: '6px 12px', backgroundColor: '#fff', color: '#dc2626', border: '1px solid #fca5a5', borderRadius: '8px', fontWeight: 800, cursor: 'pointer', fontSize: '0.78rem', flexShrink: 0 }}
                >
                  Cancel
                </button>
              </div>
            ) : !isPaid && order.khataRequest?.status === 'declined' ? (
              <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '10px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ fontSize: '0.78rem', color: '#991b1b', fontWeight: 700 }}>
                  ❌ Customer declined Khata (Collect via Cash/UPI)
                </div>
                {isReadyForPickup && (
                  <button
                    onClick={() => handleSendKhataRequest(order._id)}
                    disabled={khataLoadingId === order._id}
                    style={{ padding: '6px 12px', backgroundColor: '#f59e0b', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer', fontSize: '0.78rem', flexShrink: 0 }}
                  >
                    Retry Khata 📒
                  </button>
                )}
              </div>
            ) : !isPaid ? (
              isReadyForPickup ? (
                <button
                  onClick={() => handleSendKhataRequest(order._id)}
                  disabled={khataLoadingId === order._id}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    backgroundColor: '#fffbeb',
                    color: '#92400e',
                    border: '1.5px dashed #f59e0b',
                    borderRadius: '10px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontSize: '0.86rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    transition: 'background 0.2s',
                  }}
                >
                  <span>📒</span> Bill to Customer Khata (उधार खाता में लिखें)
                </button>
              ) : (
                <div style={{
                  padding: '8px 12px',
                  backgroundColor: '#f8fafc',
                  border: '1px dashed #cbd5e1',
                  borderRadius: '10px',
                  fontSize: '0.78rem',
                  color: '#64748b',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}>
                  <span>🛍️</span>
                  <span>Mark <strong>'Ready'</strong> to request Khata billing</span>
                </div>
              )
            ) : null}
          </div>
        )}

        {/* 🚀 EXPLICIT ACTION BUTTONS (Only for Active Orders) */}
        {isActive && (() => {
          const isPending = order.status === 'Pending';
          return (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', borderTop: '1px dashed #e2e8f0', paddingTop: '15px' }}>

              {/* Pending orders only show Accept + Cancel until the shop confirms.
                  Once accepted, the rest of the workflow appears. */}
              {isPending ? (
                <>
                  <button
                    onClick={() => updateOrderStatus(order._id, 'Accepted 👨‍🍳')}
                    style={{ flex: '1 1 100%', padding: '14px', backgroundColor: '#16a34a', color: 'white', border: 'none', borderRadius: '10px', fontWeight: '900', cursor: 'pointer', fontSize: '1.05rem', boxShadow: '0 6px 16px rgba(22, 163, 74, 0.32)' }}
                  >
                    👨‍🍳 Accept Order
                  </button>

                  <button
                    onClick={() => setActiveChatOrder(order)}
                    style={{
                      flex: '1 1 100%',
                      padding: '12px',
                      backgroundColor: '#25d366',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      fontSize: '0.92rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 12px rgba(37, 211, 102, 0.28)',
                      marginTop: '4px'
                    }}
                  >
                    <ChatIcon size={18} color="#ffffff" />
                    <span>Chat & Replace Item (ग्राहक से चैट करें)</span>
                    {Number(order.unreadCountShop) > 0 && (
                      <span style={{
                        backgroundColor: '#ef4444',
                        color: '#fff',
                        borderRadius: '999px',
                        padding: '1px 7px',
                        fontSize: '0.72rem',
                        fontWeight: 900
                      }}>
                        {order.unreadCountShop} new
                      </span>
                    )}
                  </button>

                  <button
                    onClick={() => updateOrderStatus(order._id, 'Cancelled ❌')}
                    style={{ flex: '1 1 100%', padding: '10px', backgroundColor: 'transparent', color: '#ef4444', border: '1px dashed #fca5a5', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem', marginTop: '4px' }}
                  >
                    ❌ Cancel Order
                  </button>
                </>
              ) : isDelivery ? (
                <>
                  {order.status === 'Accepted 👨‍🍳' && (
                    <>
                      <button
                        onClick={() => updateOrderStatus(order._id, 'Packing 📦')}
                        style={{ flex: '1 1 45%', padding: '12px', backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem' }}
                      >
                        📦 Start Packing
                      </button>
                      <button
                        onClick={() => updateOrderStatus(order._id, 'Out for Delivery 🛵')}
                        style={{ flex: '1 1 45%', padding: '12px', backgroundColor: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '900', cursor: 'pointer', fontSize: '0.9rem', boxShadow: '0 4px 10px rgba(22, 163, 74, 0.25)' }}
                      >
                        🛵 Out for Delivery
                      </button>
                    </>
                  )}

                  {order.status === 'Packing 📦' && (
                    <button
                      onClick={() => updateOrderStatus(order._id, 'Out for Delivery 🛵')}
                      style={{ flex: '1 1 100%', padding: '14px', backgroundColor: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '10px', fontWeight: '900', cursor: 'pointer', fontSize: '1rem', boxShadow: '0 6px 16px rgba(22, 163, 74, 0.3)' }}
                    >
                      🛵 Send Out for Delivery
                    </button>
                  )}

                  {order.status === 'Out for Delivery 🛵' && (
                    <div style={{ flex: '1 1 100%', background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '12px', padding: '14px', boxSizing: 'border-box' }}>
                      <div style={{ fontSize: '0.86rem', fontWeight: 900, color: '#166534', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>🔐</span> Handover Verification (Enter Customer's 4-Digit OTP):
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength="4"
                          placeholder="4-digit OTP"
                          value={deliveryOtpInputs[order._id] || ''}
                          onChange={(e) => setDeliveryOtpInputs(prev => ({ ...prev, [order._id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                          style={{ flex: '1 1 140px', padding: '10px 14px', fontSize: '1.2rem', fontWeight: 900, letterSpacing: '6px', textAlign: 'center', border: '2px solid #86efac', borderRadius: '8px', background: '#ffffff', color: '#0f172a' }}
                        />
                        <button
                          type="button"
                          disabled={isVerifyingOtp[order._id] || (deliveryOtpInputs[order._id] || '').length < 4}
                          onClick={() => handleVerifyDeliveryOtp(order._id)}
                          style={{
                            padding: '10px 18px',
                            backgroundColor: (deliveryOtpInputs[order._id] || '').length === 4 ? '#16a34a' : '#94a3b8',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '8px',
                            fontWeight: 900,
                            fontSize: '0.92rem',
                            cursor: (deliveryOtpInputs[order._id] || '').length === 4 ? 'pointer' : 'not-allowed',
                            boxShadow: '0 4px 12px rgba(22, 163, 74, 0.28)',
                          }}
                        >
                          {isVerifyingOtp[order._id] ? 'Verifying…' : 'Verify & Deliver ✅'}
                        </button>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#15803d', marginTop: '6px' }}>
                        Customer screen shows a 4-digit code. Delivery boy must enter it to complete delivery.
                      </div>
                    </div>
                  )}

                  <button
                    onClick={() => setActiveChatOrder(order)}
                    style={{
                      flex: '1 1 100%',
                      padding: '12px',
                      backgroundColor: '#25d366',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      fontSize: '0.92rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 12px rgba(37, 211, 102, 0.28)',
                      marginTop: '4px'
                    }}
                  >
                    <ChatIcon size={18} color="#ffffff" />
                    <span>Chat & Replace Item (ग्राहक से चैट करें)</span>
                  </button>

                  <button
                    onClick={() => updateOrderStatus(order._id, 'Cancelled ❌')}
                    style={{ flex: '1 1 100%', padding: '10px', backgroundColor: 'transparent', color: '#ef4444', border: '1px dashed #fca5a5', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem', marginTop: '4px' }}
                  >
                    ❌ Cancel Order
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => updateOrderStatus(order._id, 'Packing 📦')}
                    style={{ flex: '1 1 45%', padding: '10px', backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem' }}
                  >
                    📦 Packing
                  </button>

                  <button
                    onClick={() => updateOrderStatus(order._id, 'Ready to Collect 🛍️')}
                    style={{ flex: '1 1 45%', padding: '10px', backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem' }}
                  >
                    🛍️ Ready
                  </button>

                  <button
                    onClick={() => setActiveChatOrder(order)}
                    style={{
                      flex: '1 1 100%',
                      padding: '12px',
                      backgroundColor: '#25d366',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      fontSize: '0.92rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 12px rgba(37, 211, 102, 0.28)',
                      marginTop: '4px'
                    }}
                  >
                    <ChatIcon size={18} color="#ffffff" />
                    <span>Chat & Replace Item (ग्राहक से चैट करें)</span>
                    {Number(order.unreadCountShop) > 0 && (
                      <span style={{
                        backgroundColor: '#ef4444',
                        color: '#fff',
                        borderRadius: '999px',
                        padding: '1px 7px',
                        fontSize: '0.72rem',
                        fontWeight: 900
                      }}>
                        {order.unreadCountShop} new
                      </span>
                    )}
                  </button>

                  <button
                    onClick={() => updateOrderStatus(order._id, 'Picked Up ✅')}
                    style={{
                      flex: '1 1 100%',
                      padding: isArrived ? '14px' : '12px',
                      backgroundColor: isArrived ? (!isPaid && order.paymentMethod === 'POP' ? '#ea580c' : '#16a34a') : '#0c831f',
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      fontSize: isArrived ? '1.02rem' : '1rem',
                      boxShadow: isArrived ? '0 6px 16px rgba(234, 88, 12, 0.3)' : '0 4px 10px rgba(12, 131, 31, 0.2)',
                      marginTop: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px'
                    }}
                  >
                    {isArrived
                      ? (!isPaid && order.paymentMethod === 'POP'
                        ? `💵 Collect ₹${order.totalAmount} & Hand Over (Token #${shortId}) ✅`
                        : `📦 Hand Over Order (Token #${shortId}) ✅`)
                      : '✅ Mark as Picked Up'}
                  </button>

                  <button
                    onClick={() => updateOrderStatus(order._id, 'Cancelled ❌')}
                    style={{ flex: '1 1 100%', padding: '10px', backgroundColor: 'transparent', color: '#ef4444', border: '1px dashed #fca5a5', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.9rem', marginTop: '4px' }}
                  >
                    ❌ Cancel Order
                  </button>
                </>
              )}
            </div>
          );
        })()}

      </div>
    );
}
