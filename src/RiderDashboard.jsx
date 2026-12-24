import React, { useState, useEffect, useCallback } from "react";
import { BASE_URL, riderFetch } from "./utils/api.js";
import { useToast } from "./ui/DialogProvider.jsx";

const formatTime = (iso) => {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const getDeliveryMapsUrl = (addr) => {
  if (!addr) return "";
  if (Number.isFinite(Number(addr.latitude)) && Number.isFinite(Number(addr.longitude)) && (addr.latitude || addr.longitude)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${addr.latitude},${addr.longitude}`;
  }
  const text = [addr.line1, addr.line2, addr.landmark, addr.pincode].filter(Boolean).join(", ");
  return text ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}` : "";
};

export default function RiderDashboard({ session, onLogout }) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState("active");
  const [historyRange, setHistoryRange] = useState("today");
  const [data, setData] = useState({
    rider: session?.rider || {},
    shop: session?.shop || {},
    summary: {
      activeCount: 0,
      deliveredTodayCount: 0,
      totalDeliveredCount: 0,
      codTodayAmount: 0,
      codTodayCount: 0,
      codUnsettledAmount: 0,
      codUnsettledCount: 0,
      codSettledAmount: 0,
      codSettledTodayAmount: 0,
    },
    activeOrders: [],
    pastOrders: [],
  });
  const [loading, setLoading] = useState(true);
  const [otpInputs, setOtpInputs] = useState({});
  const [busyOrderId, setBusyOrderId] = useState(null);
  const [expandedOrderId, setExpandedOrderId] = useState(null);

  const riderId = session?.rider?._id;

  const fetchOrders = useCallback(async (rangeOverride) => {
    const r = rangeOverride || historyRange;
    try {
      const res = await riderFetch(session, `/rider/orders?range=${encodeURIComponent(r)}&t=${Date.now()}`);
      if (res.status === 401 || res.status === 403) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || "Rider session ended. Please log in again.", "error");
        onLogout();
        return;
      }
      if (!res.ok) return;
      const json = await res.json();
      setData(json);
    } catch {
      /* offline transient */
    } finally {
      setLoading(false);
    }
  }, [session, historyRange, onLogout, toast]);

  useEffect(() => {
    fetchOrders(historyRange);
  }, [fetchOrders, historyRange]);

  // Real-time SSE + 12s poll fallback + visibility/focus refresh
  useEffect(() => {
    if (!riderId || !session?.token) return;
    let es = null;
    try {
      es = new EventSource(`${BASE_URL}/rider-events/${riderId}?token=${encodeURIComponent(session.token)}`);
      es.addEventListener("refresh_orders", () => fetchOrders());
    } catch {}

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") fetchOrders();
    }, 12000);

    const onVisible = () => {
      if (document.visibilityState === "visible") fetchOrders();
    };
    window.addEventListener("focus", fetchOrders);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (es) es.close();
      clearInterval(interval);
      window.removeEventListener("focus", fetchOrders);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [riderId, session?.token, fetchOrders]);

  const handleStartDelivery = async (orderId) => {
    setBusyOrderId(orderId);
    try {
      const res = await riderFetch(session, `/rider/orders/${orderId}/start-delivery`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        return toast(json.error || "Could not start delivery", "error");
      }
      toast("Marked Out for Delivery! 🛵", "success");
      fetchOrders();
    } catch {
      toast("Network error updating delivery", "error");
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleVerifyOtp = async (orderId) => {
    const otp = String(otpInputs[orderId] || "").trim();
    if (!/^\d{4}$/.test(otp)) {
      return toast("Please enter the customer's 4-digit Delivery OTP", "warning");
    }
    setBusyOrderId(orderId);
    try {
      const res = await riderFetch(session, `/rider/orders/${orderId}/verify-delivery-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ otp }),
      });
      const json = await res.json();
      if (!res.ok) {
        return toast(json.error || "Incorrect OTP", "error");
      }
      toast("Delivery completed! 🎉", "success");
      setOtpInputs((prev) => ({ ...prev, [orderId]: "" }));
      fetchOrders();
    } catch {
      toast("Network error verifying OTP", "error");
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleLogoutClick = async () => {
    try {
      await riderFetch(session, "/rider/logout", { method: "POST" });
    } catch {}
    onLogout();
  };

  const { rider, shop, summary, activeOrders, pastOrders } = data;

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#f1f5f9", paddingBottom: "40px" }}>
      {/* TOP BAR */}
      <div style={{
        background: "linear-gradient(135deg, #0f172a 0%, #065f46 100%)",
        color: "#fff",
        padding: "16px 18px",
        position: "sticky",
        top: 0,
        zIndex: 40,
        boxShadow: "0 4px 16px rgba(0, 0, 0, 0.18)",
      }}>
        <div style={{ maxWidth: "820px", margin: "0 auto", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "1.25rem", fontWeight: 900 }}>🛵 {rider.name || "Delivery Partner"}</span>
              {rider.vehicle && (
                <span style={{ fontSize: "0.72rem", backgroundColor: "rgba(255,255,255,0.16)", padding: "2px 8px", borderRadius: "99px", fontWeight: 700 }}>
                  {rider.vehicle}
                </span>
              )}
            </div>
            <div style={{ fontSize: "0.8rem", color: "#a7f3d0", marginTop: "2px", fontWeight: 600 }}>
              🏪 {shop.name || "Store"} · 📞 {rider.phone}
            </div>
          </div>

          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            {shop.phone && (
              <a
                href={`tel:${shop.phone}`}
                style={{
                  padding: "7px 11px",
                  borderRadius: "9px",
                  backgroundColor: "rgba(255,255,255,0.15)",
                  color: "#fff",
                  textDecoration: "none",
                  fontSize: "0.78rem",
                  fontWeight: 800,
                }}
              >
                📞 Call Shop
              </a>
            )}
            <button
              type="button"
              onClick={() => fetchOrders()}
              style={{
                padding: "7px 11px",
                borderRadius: "9px",
                border: "1px solid rgba(255,255,255,0.28)",
                backgroundColor: "transparent",
                color: "#fff",
                fontSize: "0.78rem",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              🔄 Refresh
            </button>
            <button
              type="button"
              onClick={handleLogoutClick}
              style={{
                padding: "7px 11px",
                borderRadius: "9px",
                border: "none",
                backgroundColor: "#ef4444",
                color: "#fff",
                fontSize: "0.78rem",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Logout
            </button>
          </div>
        </div>
      </div>

      {/* MAIN CONTAINER */}
      <div style={{ maxWidth: "820px", margin: "16px auto 0", padding: "0 14px" }}>
        {/* 4 SUMMARY KPI CARDS */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: "10px",
          marginBottom: "16px",
        }}>
          <div style={kpiCardStyle("#eff6ff", "#bfdbfe")}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#1d4ed8", textTransform: "uppercase" }}>Active Deliveries</div>
            <div style={{ fontSize: "1.6rem", fontWeight: 900, color: "#0f172a", marginTop: "2px" }}>{summary.activeCount}</div>
            <div style={{ fontSize: "0.72rem", color: "#475569" }}>Assigned to you now</div>
          </div>

          <div style={kpiCardStyle("#ecfdf5", "#a7f3d0")}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#047857", textTransform: "uppercase" }}>Delivered Today</div>
            <div style={{ fontSize: "1.6rem", fontWeight: 900, color: "#065f46", marginTop: "2px" }}>{summary.deliveredTodayCount}</div>
            <div style={{ fontSize: "0.72rem", color: "#475569" }}>Lifetime total: {summary.totalDeliveredCount}</div>
          </div>

          <div style={kpiCardStyle("#fefce8", "#fde047")}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#a16207", textTransform: "uppercase" }}>Today's COD Cash</div>
            <div style={{ fontSize: "1.6rem", fontWeight: 900, color: "#854d0e", marginTop: "2px" }}>₹{summary.codTodayAmount}</div>
            <div style={{ fontSize: "0.72rem", color: "#713f12" }}>{summary.codTodayCount} cash order(s) today</div>
          </div>

          <div style={kpiCardStyle(summary.codUnsettledAmount > 0 ? "#fff7ed" : "#f0fdf4", summary.codUnsettledAmount > 0 ? "#fdba74" : "#86efac")}>
            <div style={{ fontSize: "0.72rem", fontWeight: 800, color: summary.codUnsettledAmount > 0 ? "#c2410c" : "#15803d", textTransform: "uppercase" }}>
              Cash To Give Shop
            </div>
            <div style={{ fontSize: "1.6rem", fontWeight: 900, color: summary.codUnsettledAmount > 0 ? "#9a3412" : "#166534", marginTop: "2px" }}>
              ₹{summary.codUnsettledAmount}
            </div>
            <div style={{ fontSize: "0.72rem", color: "#475569" }}>
              {summary.codUnsettledAmount > 0 ? `${summary.codUnsettledCount} pending handover` : "All settled ✓"}
            </div>
          </div>
        </div>

        {/* TABS */}
        <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
          <button
            type="button"
            onClick={() => setActiveTab("active")}
            style={tabBtnStyle(activeTab === "active")}
          >
            🛵 Active Deliveries ({activeOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("history")}
            style={tabBtnStyle(activeTab === "history")}
          >
            📜 Past Deliveries & Cash
          </button>
        </div>

        {loading ? (
          <div style={{ padding: "40px", textAlign: "center", backgroundColor: "#fff", borderRadius: "16px", color: "#64748b", fontWeight: 700 }}>
            Loading deliveries...
          </div>
        ) : activeTab === "active" ? (
          activeOrders.length === 0 ? (
            <div style={{ padding: "44px 20px", textAlign: "center", backgroundColor: "#fff", borderRadius: "16px", border: "1px dashed #cbd5e1" }}>
              <div style={{ fontSize: "2.4rem", marginBottom: "8px" }}>☕</div>
              <div style={{ fontSize: "1.05rem", fontWeight: 800, color: "#0f172a" }}>No Active Deliveries Assigned</div>
              <p style={{ margin: "6px 0 0", fontSize: "0.85rem", color: "#64748b" }}>
                New orders assigned to you by {shop.name || "the shop"} will appear here automatically.
              </p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              {activeOrders.map((order) => {
                const shortId = String(order._id || "").slice(-5).toUpperCase();
                const isCod = order.paymentMethod === "POP";
                const isOutForDelivery = order.status === "Out for Delivery 🛵";
                const mapsUrl = getDeliveryMapsUrl(order.deliveryAddress);
                const receiverPhone = order.deliveryAddress?.phone;
                const callPhone = receiverPhone || order.userPhone;
                const isExpanded = expandedOrderId === order._id;

                return (
                  <div
                    key={order._id}
                    style={{
                      backgroundColor: "#fff",
                      borderRadius: "16px",
                      padding: "16px",
                      border: isOutForDelivery ? "2px solid #059669" : "1px solid #cbd5e1",
                      boxShadow: "0 4px 12px rgba(15, 23, 42, 0.06)",
                    }}
                  >
                    {/* Header row */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", marginBottom: "10px" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 900, fontSize: "1.05rem", color: "#0f172a" }}>Order #{shortId}</span>
                          <span style={{
                            fontSize: "0.74rem",
                            fontWeight: 800,
                            padding: "3px 9px",
                            borderRadius: "99px",
                            backgroundColor: isOutForDelivery ? "#dcfce7" : "#dbeafe",
                            color: isOutForDelivery ? "#166534" : "#1e40af",
                          }}>
                            {order.status}
                          </span>
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "#64748b", marginTop: "3px" }}>
                          Placed {formatTime(order.createdAt)} · {(order.items || []).length} item(s)
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: "1.2rem", fontWeight: 900, color: "#0f172a" }}>₹{order.totalAmount}</div>
                      </div>
                    </div>

                    {/* Collect Cash vs UPI Paid Banner */}
                    <div style={{
                      padding: "10px 12px",
                      borderRadius: "12px",
                      marginBottom: "12px",
                      backgroundColor: isCod ? "#fffbeb" : "#ecfdf5",
                      border: isCod ? "1px solid #fcd34d" : "1px solid #a7f3d0",
                      color: isCod ? "#92400e" : "#065f46",
                      fontWeight: 900,
                      fontSize: "0.9rem",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}>
                      {isCod ? (
                        <>
                          <span>💵 COLLECT CASH ON DELIVERY</span>
                          <span style={{ fontSize: "1.05rem" }}>₹{order.totalAmount}</span>
                        </>
                      ) : (
                        <>
                          <span>✅ {order.paymentStatus === "Paid" ? "UPI PAID ONLINE" : "UPI PAYMENT (VERIFY WITH SHOP)"}</span>
                          <span style={{ fontSize: "0.8rem" }}>No Cash</span>
                        </>
                      )}
                    </div>

                    {/* Customer & Address Block */}
                    <div style={{
                      backgroundColor: "#f8fafc",
                      borderRadius: "12px",
                      padding: "12px",
                      border: "1px solid #e2e8f0",
                      marginBottom: "12px",
                    }}>
                      <div style={{ fontWeight: 800, color: "#0f172a", fontSize: "0.92rem", marginBottom: "4px" }}>
                        👤 {order.userName || "Customer"}
                      </div>
                      <div style={{ fontSize: "0.84rem", color: "#334155", lineHeight: 1.45 }}>
                        <span style={{ fontWeight: 800 }}>[{order.deliveryAddress?.label || "Home"}]</span>{" "}
                        {order.deliveryAddress?.line1}
                        {order.deliveryAddress?.line2 ? `, ${order.deliveryAddress.line2}` : ""}
                        {order.deliveryAddress?.landmark ? ` (Near ${order.deliveryAddress.landmark})` : ""}
                        {order.deliveryAddress?.pincode ? ` — ${order.deliveryAddress.pincode}` : ""}
                      </div>

                      <div style={{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
                        {callPhone && (
                          <a href={`tel:${callPhone}`} style={actionLinkBtn("#0f172a", "#fff")}>
                            📞 Call {receiverPhone ? "Receiver" : "Customer"} ({callPhone})
                          </a>
                        )}
                        {receiverPhone && order.userPhone && receiverPhone !== order.userPhone && (
                          <a href={`tel:${order.userPhone}`} style={actionLinkBtn("#e2e8f0", "#0f172a")}>
                            📞 Call Buyer ({order.userPhone})
                          </a>
                        )}
                        {mapsUrl && (
                          <a href={mapsUrl} target="_blank" rel="noreferrer" style={actionLinkBtn("#2563eb", "#fff")}>
                            🗺️ Open Maps Directions ↗
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Items Accordion */}
                    <button
                      type="button"
                      onClick={() => setExpandedOrderId(isExpanded ? null : order._id)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#475569",
                        fontSize: "0.8rem",
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: "0 0 10px",
                      }}
                    >
                      {isExpanded ? "▲ Hide order items" : `▼ View ${(order.items || []).length} item(s)`}
                    </button>
                    {isExpanded && (
                      <div style={{
                        backgroundColor: "#f8fafc",
                        borderRadius: "10px",
                        padding: "10px 12px",
                        marginBottom: "12px",
                        fontSize: "0.82rem",
                        color: "#334155",
                      }}>
                        {(order.items || []).map((item, idx) => (
                          <div key={idx} style={{ display: "flex", justifyContent: "space-between", padding: "3px 0" }}>
                            <span>{item.qty} × {item.name}</span>
                            <span style={{ fontWeight: 700 }}>₹{(Number(item.price) || 0) * (Number(item.qty) || 1)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Action Area */}
                    {!isOutForDelivery ? (
                      <button
                        type="button"
                        disabled={busyOrderId === order._id}
                        onClick={() => handleStartDelivery(order._id)}
                        style={{
                          width: "100%",
                          padding: "13px",
                          borderRadius: "12px",
                          border: "none",
                          backgroundColor: "#2563eb",
                          color: "#fff",
                          fontWeight: 900,
                          fontSize: "0.95rem",
                          cursor: busyOrderId === order._id ? "not-allowed" : "pointer",
                        }}
                      >
                        {busyOrderId === order._id ? "Updating..." : "🛵 Picked Up from Shop — Start Delivery"}
                      </button>
                    ) : (
                      <div style={{
                        padding: "12px",
                        borderRadius: "12px",
                        backgroundColor: "#ecfdf5",
                        border: "1px solid #a7f3d0",
                      }}>
                        <div style={{ fontSize: "0.8rem", fontWeight: 800, color: "#065f46", marginBottom: "8px" }}>
                          🔐 Ask customer for their 4-digit Delivery OTP at handover:
                        </div>
                        <div style={{ display: "flex", gap: "8px" }}>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="4-digit OTP"
                            value={otpInputs[order._id] || ""}
                            onChange={(e) => setOtpInputs((prev) => ({
                              ...prev,
                              [order._id]: e.target.value.replace(/\D/g, "").slice(0, 4),
                            }))}
                            style={{
                              width: "125px",
                              padding: "11px 12px",
                              borderRadius: "10px",
                              border: "1px solid #10b981",
                              fontWeight: 900,
                              fontSize: "1.05rem",
                              letterSpacing: "4px",
                              textAlign: "center",
                              backgroundColor: "#fff",
                            }}
                          />
                          <button
                            type="button"
                            disabled={busyOrderId === order._id}
                            onClick={() => handleVerifyOtp(order._id)}
                            style={{
                              flex: 1,
                              padding: "11px 14px",
                              borderRadius: "10px",
                              border: "none",
                              backgroundColor: "#059669",
                              color: "#fff",
                              fontWeight: 900,
                              fontSize: "0.92rem",
                              cursor: busyOrderId === order._id ? "not-allowed" : "pointer",
                            }}
                          >
                            {busyOrderId === order._id ? "Verifying..." : "✅ Complete Delivery"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* PAST DELIVERIES & CASH SUMMARY */
          <div>
            <div style={{
              backgroundColor: "#fff",
              borderRadius: "16px",
              padding: "16px",
              border: "1px solid #e2e8f0",
              marginBottom: "14px",
            }}>
              <div style={{ fontWeight: 900, color: "#0f172a", fontSize: "0.98rem", marginBottom: "10px" }}>
                💵 COD Cash & Settlement Breakdown
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" }}>
                <div style={{ padding: "10px 12px", borderRadius: "10px", backgroundColor: "#fefce8", border: "1px solid #fde047" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#a16207" }}>Today's COD Collected</div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 900, color: "#854d0e" }}>₹{summary.codTodayAmount} ({summary.codTodayCount})</div>
                </div>
                <div style={{ padding: "10px 12px", borderRadius: "10px", backgroundColor: "#fff7ed", border: "1px solid #fdba74" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#c2410c" }}>Unsettled Cash with You</div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 900, color: "#9a3412" }}>₹{summary.codUnsettledAmount} ({summary.codUnsettledCount})</div>
                </div>
                <div style={{ padding: "10px 12px", borderRadius: "10px", backgroundColor: "#f0fdf4", border: "1px solid #86efac" }}>
                  <div style={{ fontSize: "0.72rem", fontWeight: 700, color: "#15803d" }}>Already Settled with Shop</div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 900, color: "#166534" }}>₹{summary.codSettledAmount}</div>
                </div>
              </div>
            </div>

            {/* Range Filter */}
            <div style={{ display: "flex", gap: "8px", marginBottom: "12px", flexWrap: "wrap" }}>
              {[
                { key: "today", label: "Today" },
                { key: "7d", label: "Last 7 Days" },
                { key: "all", label: "All History" },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setHistoryRange(opt.key)}
                  style={{
                    padding: "7px 14px",
                    borderRadius: "99px",
                    border: historyRange === opt.key ? "none" : "1px solid #cbd5e1",
                    backgroundColor: historyRange === opt.key ? "#0f172a" : "#fff",
                    color: historyRange === opt.key ? "#fff" : "#475569",
                    fontSize: "0.8rem",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {pastOrders.length === 0 ? (
              <div style={{ padding: "36px 20px", textAlign: "center", backgroundColor: "#fff", borderRadius: "16px", color: "#64748b", fontWeight: 700 }}>
                No completed deliveries found for this period.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {pastOrders.map((order) => {
                  const shortId = String(order._id || "").slice(-5).toUpperCase();
                  const isCod = order.paymentMethod === "POP";
                  const isDelivered = order.status === "Delivered ✅";

                  return (
                    <div
                      key={order._id}
                      style={{
                        backgroundColor: "#fff",
                        borderRadius: "14px",
                        padding: "14px",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px" }}>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 900, color: "#0f172a" }}>#{shortId}</span>
                            <span style={{
                              fontSize: "0.72rem",
                              fontWeight: 800,
                              padding: "2px 8px",
                              borderRadius: "99px",
                              backgroundColor: isDelivered ? "#dcfce7" : "#fee2e2",
                              color: isDelivered ? "#166534" : "#b91c1c",
                            }}>
                              {order.status}
                            </span>
                          </div>
                          <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#1e293b", marginTop: "4px" }}>
                            👤 {order.userName || "Customer"} — {order.deliveryAddress?.line1}
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#64748b", marginTop: "2px" }}>
                            {formatTime(order.deliveredAt || order.createdAt)}
                          </div>
                        </div>

                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontWeight: 900, fontSize: "1.05rem", color: "#0f172a" }}>₹{order.totalAmount}</div>
                          {isDelivered && (
                            <div style={{
                              marginTop: "4px",
                              fontSize: "0.72rem",
                              fontWeight: 800,
                              padding: "2px 8px",
                              borderRadius: "6px",
                              backgroundColor: !isCod ? "#ecfdf5" : order.codSettledWithShop ? "#dcfce7" : "#ffedd5",
                              color: !isCod ? "#047857" : order.codSettledWithShop ? "#166534" : "#c2410c",
                            }}>
                              {!isCod
                                ? "UPI Paid ✓"
                                : order.codSettledWithShop
                                  ? "COD Settled ✓"
                                  : "COD With You ⏳"}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const kpiCardStyle = (bg, border) => ({
  backgroundColor: bg,
  border: `1px solid ${border}`,
  borderRadius: "14px",
  padding: "12px 14px",
});

const tabBtnStyle = (active) => ({
  flex: 1,
  padding: "11px 14px",
  borderRadius: "12px",
  border: active ? "none" : "1px solid #cbd5e1",
  backgroundColor: active ? "#059669" : "#fff",
  color: active ? "#fff" : "#334155",
  fontWeight: 800,
  fontSize: "0.88rem",
  cursor: "pointer",
});

const actionLinkBtn = (bg, color) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  padding: "7px 11px",
  borderRadius: "8px",
  backgroundColor: bg,
  color,
  textDecoration: "none",
  fontSize: "0.76rem",
  fontWeight: 800,
});
