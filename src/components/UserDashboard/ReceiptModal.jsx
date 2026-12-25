import React, { useState } from 'react';
import ViewReviewModal from './ViewReviewModal';
import OrderTimeline from './OrderTimeline';
import { cdnImage } from '../../utils/cloudinaryUrl.js';
import ChatIcon from '../../ui/ChatIcon.jsx';
import { extractKhataMeta, downloadReceiptPdf } from '../../utils/billReceiptGenerator.js';
import { useToast } from '../../ui/DialogProvider.jsx';

export default function ReceiptModal({ selectedOrder, setSelectedOrder, onReorderItem, user, onReviewsDeleted, onCustomerArrived, onOpenChat, onRespondKhata, isRespondingKhata }) {
  const [isViewReviewModalOpen, setIsViewReviewModalOpen] = useState(false);
  const toast = useToast();

  if (!selectedOrder) return null;

  const statusStr = (selectedOrder.status || '').toLowerCase();
  const isDelivered = statusStr.includes('✅') || statusStr.includes('🎉') || statusStr.includes('deliver');
  const isCancelled = statusStr.includes('cancel');
  const isReady = statusStr.includes('ready');
  const isArrived = Boolean(selectedOrder.customerArrivedAt);
  const isAlreadyReviewed = selectedOrder.isReviewed === true;
  const khata = extractKhataMeta(selectedOrder);
  const isPaymentPaid = selectedOrder.paymentStatus === 'Paid' || selectedOrder.paymentStatus === 'Success';
  const showPaidWatermark = khata.isKhataBill ? isPaymentPaid : isDelivered;
  const showKhataWatermark = khata.isKhataBill && !isPaymentPaid && !isCancelled;

  return (
    <>
      {/* 🌟 CSS FOR REALISTIC TORN PAPER EFFECT */}
      <style>{`
        .receipt-paper {
          position: relative;
          background: #ffffff;
          border-radius: 12px 12px 0 0;
          width: 100%;
          box-shadow: 0 10px 30px rgba(0,0,0,0.3);
        }
        /* The zig-zag bottom */
        .receipt-paper::after {
          content: "";
          position: absolute;
          bottom: -10px;
          left: 0;
          right: 0;
          height: 10px;
          background-image: 
            linear-gradient(135deg, #ffffff 50%, transparent 50%), 
            linear-gradient(225deg, #ffffff 50%, transparent 50%);
          background-position: top left, top left;
          background-size: 14px 14px;
          background-repeat: repeat-x;
        }
        .dashed-line {
          border-bottom: 2px dashed #cbd5e1;
          margin: 15px 0;
        }
      `}</style>

      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '20px', backdropFilter: 'blur(4px)' }}>

        <div style={{ width: '100%', maxWidth: '360px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>

          {/* 🧾 THE PHYSICAL RECEIPT */}
          <div className="receipt-paper">

            {/* INNER SCROLLABLE CONTENT (So it doesn't cut off the zig-zag!) */}
            <div style={{ padding: '30px 25px', overflowY: 'auto', maxHeight: '65vh', fontFamily: 'system-ui, -apple-system, sans-serif' }}>

              {/* PRINTER HEADER */}
              <div style={{ textAlign: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '0.75rem', color: khata.isKhataBill ? '#b45309' : '#64748b', fontWeight: '800', letterSpacing: '2px', textTransform: 'uppercase' }}>
                  {khata.isKhataBill ? 'STORE KHATA RECEIPT' : 'CASH RECEIPT'}
                </span>
                <h3 style={{ margin: '8px 0 4px 0', color: '#0f172a', fontSize: '1.6rem', fontWeight: '900', textTransform: 'uppercase' }}>
                  {selectedOrder.shopId?.name || "LOCAL SHOP"}
                </h3>
                <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '500' }}>
                  {new Date(selectedOrder.createdAt).toLocaleDateString()} • {new Date(selectedOrder.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>

                {/* 🏷️ COUNTER PICKUP TOKEN OR DELIVERY OTP */}
                {selectedOrder.fulfillmentType === 'DELIVERY' ? (
                  <div style={{
                    marginTop: '10px',
                    display: 'inline-block',
                    background: '#f0fdf4',
                    border: '2px dashed #16a34a',
                    borderRadius: '12px',
                    padding: '8px 20px',
                  }}>
                    <div style={{ fontSize: '0.68rem', color: '#166534', fontWeight: 900, letterSpacing: '1px' }}>
                      🛵 DELIVERY HANDOVER OTP
                    </div>
                    <div style={{ fontSize: '1.8rem', color: '#16a34a', fontWeight: 900, letterSpacing: '4px', fontFamily: 'monospace' }}>
                      {selectedOrder.deliveryOtp || '----'}
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#4b5563', marginTop: '2px', fontWeight: 600 }}>
                      Share with delivery partner upon delivery
                    </div>
                  </div>
                ) : (
                  <div style={{
                    marginTop: '10px',
                    display: 'inline-block',
                    background: '#f8fafc',
                    border: '2px dashed #0f172a',
                    borderRadius: '10px',
                    padding: '6px 18px',
                  }}>
                    <div style={{ fontSize: '0.66rem', color: '#64748b', fontWeight: 800, letterSpacing: '1px' }}>PICKUP TOKEN</div>
                    <div style={{ fontSize: '1.45rem', color: '#0f172a', fontWeight: 900, letterSpacing: '1.5px' }}>
                      #{selectedOrder._id?.slice(-5).toUpperCase()}
                    </div>
                  </div>
                )}
              </div>

              <div className="dashed-line"></div>

              {/* 🏆 VERIFIED / PAID / KHATA DUE WATERMARK STAMP */}
              {showPaidWatermark && (
                <div style={{ position: 'absolute', top: '25%', left: '50%', transform: 'translate(-50%, -50%) rotate(-20deg)', color: 'rgba(22, 163, 74, 0.15)', border: '6px solid rgba(22, 163, 74, 0.15)', padding: '10px 20px', borderRadius: '12px', fontSize: '2.5rem', fontWeight: '900', letterSpacing: '6px', zIndex: 0, pointerEvents: 'none', textTransform: 'uppercase' }}>
                  VERIFIED<br /><span style={{ fontSize: '1.2rem', display: 'block', textAlign: 'center', letterSpacing: '2px', marginTop: '4px' }}>PAID</span>
                </div>
              )}
              {showKhataWatermark && (
                <div style={{ position: 'absolute', top: '25%', left: '50%', transform: 'translate(-50%, -50%) rotate(-20deg)', color: 'rgba(217, 119, 6, 0.18)', border: '6px solid rgba(217, 119, 6, 0.18)', padding: '10px 20px', borderRadius: '12px', fontSize: '2.1rem', fontWeight: '900', letterSpacing: '4px', zIndex: 0, pointerEvents: 'none', textTransform: 'uppercase', textAlign: 'center' }}>
                  KHATA<br /><span style={{ fontSize: '1.1rem', display: 'block', letterSpacing: '2px', marginTop: '4px' }}>{khata.isSplit ? 'PARTIAL DUE' : 'DUE'}</span>
                </div>
              )}

              {/* 🕐 ORDER TIMELINE */}
              <div style={{ position: 'relative', zIndex: 1 }}>
                {selectedOrder._id && selectedOrder.status && (
                  <OrderTimeline order={selectedOrder} />
                )}
              </div>

              {/* UPLOADED PARCHI (If exists) */}
              {(selectedOrder.imageUrl || selectedOrder.parchiImage || selectedOrder.image) && (
                <div style={{ marginBottom: '15px', textAlign: 'center' }}>
                  <span style={{ display: 'block', fontSize: '0.75rem', color: '#64748b', fontWeight: '800', marginBottom: '8px', letterSpacing: '1px' }}>ATTACHED LIST</span>
                  <img src={cdnImage(selectedOrder.imageUrl || selectedOrder.parchiImage || selectedOrder.image, 400)} alt="Uploaded Parchi" loading="lazy" decoding="async" style={{ maxWidth: '100%', maxHeight: '120px', borderRadius: '8px', objectFit: 'contain', border: '1px solid #e2e8f0', padding: '4px' }} />
                </div>
              )}

              {/* ITEMS TABLE */}
              <div style={{ marginBottom: '10px' }}>
                {selectedOrder.items && selectedOrder.items.length > 0 ? (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem', fontVariantNumeric: 'tabular-nums' }}>
                    <thead>
                      <tr style={{ color: '#64748b', fontSize: '0.75rem', fontWeight: '800' }}>
                        <td style={{ paddingBottom: '8px', textAlign: 'left' }}>ITEM</td>
                        <td style={{ paddingBottom: '8px', textAlign: 'center' }}>QTY</td>
                        <td style={{ paddingBottom: '8px', textAlign: 'right' }}>PRICE</td>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedOrder.items.map((item, i) => {
                        const price = item.price || item.sellingPrice || item.mrp || item.product?.sellingPrice || item.product?.mrp || 0;
                        return (
                          <tr key={i}>
                            <td style={{ padding: '6px 0', color: '#0f172a', fontWeight: '700', verticalAlign: 'top', width: '55%' }}>
                              {item.isCombo ? (
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span>{item.emoji || '🎁'}</span>
                                    <span>{item.name}</span>
                                    <span style={{ fontSize: '0.62rem', backgroundColor: '#fef08a', color: '#854d0e', padding: '1px 5px', borderRadius: '4px', fontWeight: 800 }}>COMBO</span>
                                  </div>
                                  {Array.isArray(item.comboItems) && item.comboItems.length > 0 && (
                                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: '500', marginTop: '2px', lineHeight: '1.2' }}>
                                      {item.comboItems.map(ci => ci.name).join(', ')}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                item.name
                              )}
                            </td>
                            <td style={{ padding: '6px 0', textAlign: 'center', color: '#475569', verticalAlign: 'top', fontWeight: '600' }}>
                              x{item.qty}
                            </td>
                            <td style={{ padding: '6px 0', textAlign: 'right', fontWeight: '800', color: '#0f172a', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <span>₹{price * item.qty}</span>
                                {onReorderItem && !isCancelled && (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); onReorderItem(item); }}
                                    aria-label={`Reorder ${item.name}`}
                                    style={{
                                      background: '#16a34a', color: '#fff', border: 'none',
                                      width: '22px', height: '22px', borderRadius: '7px',
                                      fontWeight: 900, fontSize: '0.85rem', cursor: 'pointer',
                                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                      boxShadow: '0 2px 6px rgba(22,163,74,0.32)',
                                      lineHeight: 1,
                                    }}
                                  >+</button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div style={{ textAlign: 'center', padding: '10px', color: '#64748b', fontStyle: 'italic', fontSize: '0.85rem' }}>Items are being processed...</div>
                )}
              </div>

              <div className="dashed-line"></div>

              {/* TOTALS */}
              {Number(selectedOrder.deliveryFee || 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', fontSize: '0.85rem', color: '#64748b', fontWeight: '600' }}>
                  <span>🛵 Delivery Fee</span>
                  <span>₹{selectedOrder.deliveryFee}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '12px 0 15px 0' }}>
                <span style={{ fontSize: '1.1rem', color: '#0f172a', fontWeight: '900', textTransform: 'uppercase' }}>Total</span>
                <span style={{ fontSize: '1.3rem', color: '#0f172a', fontWeight: '900' }}>
                  {typeof selectedOrder.totalAmount === 'number' ? `₹${selectedOrder.totalAmount}` : selectedOrder.totalAmount}
                </span>
              </div>

              {/* 🛵 DELIVERY ADDRESS DETAILS */}
              {selectedOrder.fulfillmentType === 'DELIVERY' && selectedOrder.deliveryAddress && (
                <div style={{ marginTop: '10px', padding: '10px 12px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '0.78rem' }}>
                  <div style={{ fontWeight: '800', color: '#0f172a', marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span>🛵 Delivering To:</span>
                    <span style={{ color: '#16a34a' }}>{selectedOrder.deliveryAddress.label || 'Home'}</span>
                  </div>
                  <div style={{ color: '#475569', lineHeight: 1.3 }}>
                    {[selectedOrder.deliveryAddress.line1, selectedOrder.deliveryAddress.landmark, selectedOrder.deliveryAddress.pincode].filter(Boolean).join(', ')}
                  </div>
                </div>
              )}

              {/* 📒 KHATA SUMMARY BOX INSIDE RECEIPT */}
              {(khata.addedDue > 0 || khata.previousDue > 0) && (
                <div style={{
                  marginTop: '10px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: khata.addedDue > 0 ? '#fffbeb' : '#eff6ff',
                  border: `1px solid ${khata.addedDue > 0 ? '#fcd34d' : '#bfdbfe'}`,
                  fontSize: '0.78rem',
                  color: khata.addedDue > 0 ? '#78350f' : '#1e3a8a',
                }}>
                  <div style={{ fontWeight: 900, marginBottom: '4px' }}>
                    {khata.isFirstKhata
                      ? '🆕 FIRST KHATA ENTRY • ACCOUNT OPENED'
                      : khata.addedDue > 0
                        ? '📒 STORE KHATA LEDGER SUMMARY'
                        : 'ℹ️ PREVIOUS KHATA BALANCE REMINDER'}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Previous Khata Due</span>
                    <strong>₹{khata.previousDue}</strong>
                  </div>
                  {khata.paidNow > 0 && khata.addedDue > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', fontWeight: 700 }}>
                      <span>Paid Now ({khata.paidVia})</span>
                      <strong>-₹{khata.paidNow}</strong>
                    </div>
                  )}
                  {khata.addedDue > 0 && (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Added to Khata</span>
                        <strong>+₹{khata.addedDue}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', paddingTop: '4px', borderTop: '1px dashed #d97706', fontWeight: 900, color: '#991b1b' }}>
                        <span>Net Khata At Billing</span>
                        <span>₹{khata.newTotalDue}</span>
                      </div>
                    </>
                  )}
                  {khata.isKhataBill && (
                    <div style={{ marginTop: '4px', fontWeight: 800, color: isPaymentPaid ? '#15803d' : '#b45309' }}>
                      Status: {isPaymentPaid ? '✅ This Bill Settled' : '⏳ Khata Payment Pending'}
                    </div>
                  )}
                </div>
              )}

              {selectedOrder.paymentMethod === 'UPI' && selectedOrder.upiTransactionId && (
                <div style={{
                  marginTop: '12px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  backgroundColor: isPaymentPaid ? '#f0fdf4' : '#fffbeb',
                  border: `1px solid ${isPaymentPaid ? '#bbf7d0' : '#fde68a'}`,
                  fontSize: '0.78rem',
                  fontWeight: 800,
                  color: isPaymentPaid ? '#166534' : '#92400e',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}>
                  <span>UPI Ref / UTR</span>
                  <span>{selectedOrder.upiTransactionId}</span>
                </div>
              )}

              {/* PRINTER FOOTER */}
              <div style={{ textAlign: 'center', marginTop: '20px' }}>
                <div style={{ fontSize: '0.8rem', color: '#94a3b8', fontWeight: '600' }}>
                  Thank you for shopping with us!
                </div>
              </div>

            </div>
          </div>

          {/* 🌟 FLOATING ACTIONS BELOW THE RECEIPT */}
          <div style={{ marginTop: '25px', width: '100%', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
            <button
              type="button"
              onClick={async () => {
                try {
                  toast('Generating PDF bill…', 'info');
                  await downloadReceiptPdf(selectedOrder, selectedOrder.shopId);
                  toast('📄 Official PDF Bill Downloaded!', 'success');
                } catch {
                  toast('Could not download PDF bill', 'error');
                }
              }}
              style={{
                width: '100%',
                padding: '12px',
                background: '#ffffff',
                color: '#1d4ed8',
                border: 'none',
                borderRadius: '12px',
                fontSize: '0.92rem',
                fontWeight: '800',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
              }}
            >
              📄 Download Official PDF Bill
            </button>

            {/* 📍 "I'm at the Shop" counter arrival button / banner - Pickup orders only */}
            {!isDelivered && !isCancelled && selectedOrder.fulfillmentType !== 'DELIVERY' && (isReady || isArrived) && (
              selectedOrder.customerArrivedAt ? (
                <div style={{
                  width: '100%',
                  padding: '12px 14px',
                  background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
                  border: '2px solid #f59e0b',
                  borderRadius: '12px',
                  color: '#92400e',
                  textAlign: 'center',
                  boxShadow: '0 4px 15px rgba(245, 158, 11, 0.25)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '2px'
                }}>
                  <div style={{ fontSize: '0.92rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span>🔔</span> Shopkeeper Alerted!
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 700 }}>
                    Show Token <strong>#{selectedOrder._id?.slice(-5).toUpperCase()}</strong> at counter
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => onCustomerArrived && onCustomerArrived(selectedOrder._id)}
                  style={{
                    width: '100%',
                    padding: '13px',
                    background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '12px',
                    fontSize: '0.95rem',
                    fontWeight: '800',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 16px rgba(245, 158, 11, 0.35)'
                  }}
                >
                  <span style={{ fontSize: '1.2rem' }}>📍</span> I'm at the Shop (दुकान पर पहुँच गए)
                </button>
              )
            )}

            {/* 📒 Live Khata Billing Request Banner inside Receipt */}
            {!isDelivered && !isCancelled && selectedOrder.khataRequest?.status === 'pending' && (
              <div style={{
                width: '100%',
                padding: '12px 14px',
                background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
                border: '2px solid #f59e0b',
                borderRadius: '12px',
                boxShadow: '0 4px 15px rgba(245, 158, 11, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '1.3rem' }}>📒</span>
                  <div style={{ textAlign: 'left' }}>
                    <div style={{ fontSize: '0.9rem', fontWeight: 900, color: '#92400e' }}>
                      Khata Billing Request
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 600 }}>
                      {selectedOrder.shopId?.name || 'Shop'} wants to bill <strong>₹{selectedOrder.khataRequest?.amount || selectedOrder.totalAmount}</strong> to your Store Khata.
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                  <button
                    onClick={() => onRespondKhata && onRespondKhata(selectedOrder._id, 'accept')}
                    disabled={isRespondingKhata === selectedOrder._id}
                    style={{
                      flex: 1,
                      padding: '10px 8px',
                      background: '#16a34a',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '9px',
                      fontSize: '0.85rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      boxShadow: '0 3px 8px rgba(22, 163, 74, 0.3)',
                    }}
                  >
                    ✅ Accept & Add to Khata
                  </button>
                  <button
                    onClick={() => onRespondKhata && onRespondKhata(selectedOrder._id, 'decline')}
                    disabled={isRespondingKhata === selectedOrder._id}
                    style={{
                      padding: '10px 12px',
                      background: '#fff',
                      color: '#dc2626',
                      border: '1px solid #fca5a5',
                      borderRadius: '9px',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Pay Cash / UPI
                  </button>
                </div>
              </div>
            )}

            {/* 💬 WhatsApp Chat with Shopkeeper */}
            {!isDelivered && !isCancelled && (
              <button
                onClick={() => {
                  onOpenChat && onOpenChat(selectedOrder);
                  setSelectedOrder(null);
                }}
                style={{
                  width: '100%',
                  padding: '13px',
                  background: 'linear-gradient(135deg, #25d366 0%, #128c7e 100%)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '12px',
                  fontSize: '0.95rem',
                  fontWeight: '800',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 16px rgba(37, 211, 102, 0.35)'
                }}
              >
                <ChatIcon size={18} color="#ffffff" /> Chat with Shopkeeper (दुकानदार से बात करें)
              </button>
            )}

            {isDelivered && isAlreadyReviewed && (
              <button onClick={() => setIsViewReviewModalOpen(true)} style={{ width: '100%', padding: '14px', backgroundColor: '#fff', color: '#ef4444', border: 'none', borderRadius: '12px', fontSize: '1rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', boxShadow: '0 4px 15px rgba(0,0,0,0.2)' }}>
                <span style={{ fontSize: '1.2rem' }}>⭐</span> View Your Rating
              </button>
            )}

            {/* Centered Close Button */}
            <button onClick={() => setSelectedOrder(null)} style={{ background: 'rgba(255,255,255,0.2)', border: '1px solid rgba(255,255,255,0.4)', borderRadius: '30px', padding: '10px 24px', fontSize: '1rem', fontWeight: '700', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', color: '#fff', backdropFilter: 'blur(5px)' }}>
              ✖ Close Receipt
            </button>

          </div>

        </div>
      </div>

      <ViewReviewModal
        isOpen={isViewReviewModalOpen}
        onClose={() => setIsViewReviewModalOpen(false)}
        order={selectedOrder}
        user={user}
        onReviewsDeleted={onReviewsDeleted}
      />
    </>
  );
}
