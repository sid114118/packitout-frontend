import React, { useState } from "react";
import { BASE_URL } from "./utils/api.js";

export default function RiderLogin({ onLogin }) {
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [shopChoices, setShopChoices] = useState([]);
  const [selectedShopId, setSelectedShopId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e, shopIdOverride = "") => {
    e?.preventDefault();
    if (loading) return;
    setError("");
    const digitsPhone = phone.replace(/\D/g, "").slice(-10);
    const digitsPin = pin.replace(/\D/g, "");
    if (digitsPhone.length !== 10) {
      return setError("Please enter a valid 10-digit mobile number.");
    }
    if (!/^\d{4}$/.test(digitsPin)) {
      return setError("Please enter your 4-digit PIN.");
    }

    setLoading(true);
    try {
      const res = await fetch(`${BASE_URL}/rider-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: digitsPhone,
          pin: digitsPin,
          shopId: shopIdOverride || selectedShopId || undefined,
        }),
      });
      const data = await res.json();

      if (res.status === 409 && data.multipleShops && Array.isArray(data.shops)) {
        setShopChoices(data.shops);
        setSelectedShopId(data.shops[0]?._id || "");
        setError("Multiple shops found for your number. Choose the shop to log in:");
        return;
      }

      if (!res.ok) {
        return setError(data.error || "Login failed. Check your mobile number and PIN.");
      }

      try {
        localStorage.setItem("packitout_rider", JSON.stringify(data));
      } catch {}
      onLogin(data);
    } catch {
      setError("Network error. Please check your internet connection.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: "100vh",
      background: "linear-gradient(160deg, #0f172a 0%, #1e293b 55%, #064e3b 100%)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "20px",
    }}>
      <div style={{
        width: "100%",
        maxWidth: "400px",
        backgroundColor: "#fff",
        borderRadius: "20px",
        padding: "28px 24px",
        boxShadow: "0 20px 50px rgba(0, 0, 0, 0.35)",
      }}>
        <div style={{ textAlign: "center", marginBottom: "22px" }}>
          <div style={{
            width: "58px",
            height: "58px",
            borderRadius: "16px",
            backgroundColor: "#ecfdf5",
            border: "1px solid #a7f3d0",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "1.9rem",
            marginBottom: "10px",
          }}>
            🛵
          </div>
          <h2 style={{ margin: "0 0 4px", color: "#0f172a", fontSize: "1.4rem", fontWeight: 900 }}>
            Delivery Partner Login
          </h2>
          <p style={{ margin: 0, color: "#64748b", fontSize: "0.85rem" }}>
            Enter the mobile number & 4-digit PIN given by your shopkeeper
          </p>
        </div>

        <form onSubmit={(e) => handleSubmit(e)}>
          <label style={labelStyle}>Registered Mobile Number</label>
          <input
            type="tel"
            inputMode="numeric"
            placeholder="10-digit mobile number"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              if (shopChoices.length) {
                setShopChoices([]);
                setSelectedShopId("");
              }
            }}
            disabled={loading}
            maxLength={13}
            required
            style={inputStyle}
          />

          <label style={labelStyle}>4-Digit PIN</label>
          <input
            type="password"
            inputMode="numeric"
            placeholder="● ● ● ●"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            disabled={loading}
            maxLength={4}
            required
            style={{ ...inputStyle, letterSpacing: "6px", fontWeight: 800, fontSize: "1.1rem" }}
          />

          {shopChoices.length > 0 && (
            <div style={{
              marginBottom: "14px",
              padding: "12px",
              borderRadius: "12px",
              backgroundColor: "#f8fafc",
              border: "1px solid #cbd5e1",
            }}>
              <div style={{ fontSize: "0.8rem", fontWeight: 800, color: "#1e293b", marginBottom: "8px" }}>
                Select Store:
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {shopChoices.map((s) => {
                  const selected = selectedShopId === s._id;
                  return (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => {
                        setSelectedShopId(s._id);
                        handleSubmit(null, s._id);
                      }}
                      style={{
                        textAlign: "left",
                        padding: "10px 12px",
                        borderRadius: "10px",
                        border: selected ? "2px solid #059669" : "1px solid #cbd5e1",
                        backgroundColor: selected ? "#ecfdf5" : "#fff",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontWeight: 800, color: "#0f172a", fontSize: "0.9rem" }}>🏪 {s.name}</div>
                      {s.fullAddress && (
                        <div style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "2px" }}>
                          {s.fullAddress}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div style={{
              padding: "10px 12px",
              borderRadius: "10px",
              backgroundColor: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#b91c1c",
              fontSize: "0.83rem",
              fontWeight: 700,
              marginBottom: "12px",
            }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: "100%",
              padding: "13px",
              borderRadius: "12px",
              border: "none",
              backgroundColor: "#059669",
              color: "#fff",
              fontSize: "1rem",
              fontWeight: 800,
              cursor: loading ? "not-allowed" : "pointer",
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? "Signing in..." : "Login as Delivery Partner →"}
          </button>
        </form>

        <div style={{
          marginTop: "18px",
          paddingTop: "14px",
          borderTop: "1px solid #e2e8f0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: "0.8rem",
        }}>
          <button
            type="button"
            onClick={() => { window.location.hash = "#shop"; }}
            style={{
              background: "none",
              border: "none",
              color: "#2563eb",
              fontWeight: 700,
              cursor: "pointer",
              padding: 0,
            }}
          >
            🏪 Shop Owner Login
          </button>
          <button
            type="button"
            onClick={() => { window.location.hash = ""; }}
            style={{
              background: "none",
              border: "none",
              color: "#64748b",
              fontWeight: 600,
              cursor: "pointer",
              padding: 0,
            }}
          >
            Customer App ↗
          </button>
        </div>
      </div>
    </div>
  );
}

const labelStyle = {
  display: "block",
  fontSize: "0.78rem",
  fontWeight: 800,
  color: "#334155",
  marginBottom: "6px",
};

const inputStyle = {
  width: "100%",
  padding: "12px 14px",
  marginBottom: "14px",
  borderRadius: "10px",
  border: "1px solid #cbd5e1",
  fontSize: "0.95rem",
  boxSizing: "border-box",
  outline: "none",
};
