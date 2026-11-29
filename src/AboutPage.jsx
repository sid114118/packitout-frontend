import React from 'react';

const BRAND_GREEN = '#16a34a';
const BRAND_BLACK = '#0f172a';
const PARCHI_RED = '#ff4757';
const SUPPORT_PHONE = '8546075545';

export default function AboutPage({ onBack }) {
  const handleBack = () => {
    if (onBack) {
      onBack();
    } else if (typeof window !== 'undefined') {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        window.location.hash = '';
      }
    }
  };

  const handleOpenWhatsApp = () => {
    const text = encodeURIComponent("Namaste PackItOut team! Mujhe apni dukaan PackItOut se jodna hai / PackItOut ke baare me jaanna hai.");
    window.open(`https://wa.me/91${SUPPORT_PHONE}?text=${text}`, '_blank');
  };

  const handleCall = () => {
    window.location.href = `tel:+91${SUPPORT_PHONE}`;
  };

  const handleGoShopping = () => {
    window.location.hash = '';
  };

  const handleGoNearby = () => {
    window.location.hash = '#nearby';
  };

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#f8fafc',
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      color: '#0f172a',
      paddingBottom: '80px',
    }}>
      {/* 🔝 STICKY TOP NAVBAR */}
      <header style={{
        position: 'sticky',
        top: 0,
        zIndex: 100,
        backgroundColor: 'rgba(255, 255, 255, 0.95)',
        backdropFilter: 'blur(10px)',
        borderBottom: '1px solid #e2e8f0',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        maxWidth: '860px',
        margin: '0 auto',
      }}>
        <button
          type="button"
          onClick={handleBack}
          aria-label="Go Back"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            background: '#f1f5f9',
            border: 'none',
            borderRadius: '10px',
            padding: '8px 12px',
            fontSize: '0.86rem',
            fontWeight: 700,
            color: '#1e293b',
            cursor: 'pointer',
            transition: 'background 0.15s ease',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          Back
        </button>

        {/* Small Brand Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <img
            src="/icon-192.png"
            alt="PackItOut Logo"
            style={{ width: '28px', height: '28px', borderRadius: '8px', objectFit: 'cover' }}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
          <span style={{ fontWeight: 900, fontSize: '1.1rem', letterSpacing: '-0.4px' }}>
            <span style={{ color: BRAND_GREEN }}>Pack</span>
            <span style={{ color: BRAND_BLACK }}>It</span>
            <span style={{ color: PARCHI_RED }}>Out</span>
          </span>
        </div>

        <button
          type="button"
          onClick={handleGoShopping}
          style={{
            background: '#dcfce7',
            color: BRAND_GREEN,
            border: '1px solid #bbf7d0',
            borderRadius: '10px',
            padding: '7px 12px',
            fontSize: '0.78rem',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          Shop Now 🛍️
        </button>
      </header>

      {/* 🌟 MAIN CONTENT CONTAINER */}
      <main style={{ maxWidth: '860px', margin: '0 auto', padding: '20px 16px 40px' }}>

        {/* 1. HERO BANNER WITH GORAKHPUR ROOTS */}
        <div style={{
          background: 'linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%)',
          borderRadius: '24px',
          padding: '32px 20px',
          border: '1.5px solid #dcfce7',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(22, 163, 74, 0.08)',
          marginBottom: '28px',
          position: 'relative',
          overflow: 'hidden',
        }}>
          {/* Subtle background decoration */}
          <div style={{
            position: 'absolute',
            top: '-40px',
            right: '-40px',
            width: '140px',
            height: '140px',
            background: 'radial-gradient(circle, rgba(34,197,94,0.15) 0%, transparent 70%)',
            borderRadius: '50%',
            pointerEvents: 'none',
          }} />

          {/* Gorakhpur & Bharat Badge */}
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: '#ffffff',
            border: '1px solid #bbf7d0',
            padding: '6px 14px',
            borderRadius: '999px',
            fontSize: '0.8rem',
            fontWeight: 800,
            color: '#15803d',
            boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            marginBottom: '16px',
          }}>
            <span>📍 Born & Rooted in Gorakhpur (U.P.)</span>
            <span>•</span>
            <span>🇮🇳 Vocal for Local Dukaan</span>
          </div>

          {/* Logo in Hero */}
          <div style={{
            width: '74px',
            height: '74px',
            borderRadius: '20px',
            background: '#ffffff',
            border: '2px solid #bbf7d0',
            boxShadow: '0 8px 24px rgba(22, 163, 74, 0.22)',
            margin: '0 auto 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}>
            <img
              src="/icon-192.png"
              alt="PackItOut Logo"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          </div>

          <h1 style={{
            fontSize: '2rem',
            fontWeight: 900,
            letterSpacing: '-0.8px',
            margin: '0 0 10px',
            lineHeight: 1.2,
          }}>
            <span style={{ color: BRAND_GREEN }}>Pack</span>
            <span style={{ color: BRAND_BLACK }}>It</span>
            <span style={{ color: PARCHI_RED }}>Out</span>
          </h1>

          <p style={{
            fontSize: '1.05rem',
            fontWeight: 800,
            color: '#1e293b',
            margin: '0 auto 14px',
            maxWidth: '520px',
            lineHeight: 1.4,
          }}>
            Aapka Digital Kirana & Local Shopping Partner
          </p>

          <p style={{
            fontSize: '0.92rem',
            color: '#475569',
            lineHeight: 1.6,
            margin: '0 auto 22px',
            maxWidth: '600px',
          }}>
            Quick-Commerce ke jamane me, hamara sankalp hai <strong>Gorakhpur se shuru hokar har local dukaandar ko digital power dena</strong>. 
            Pack online, collect in minutes at zero waiting time!
          </p>

          {/* Quick Stats Grid */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
            gap: '12px',
            marginTop: '20px',
          }}>
            <div style={{ background: '#ffffff', padding: '12px', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: BRAND_GREEN }}>10 Mins</div>
              <div style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, marginTop: '2px' }}>Avg. Packing Time</div>
            </div>
            <div style={{ background: '#ffffff', padding: '12px', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#f59e0b' }}>₹0 Fee</div>
              <div style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, marginTop: '2px' }}>Zero Platform Cuts</div>
            </div>
            <div style={{ background: '#ffffff', padding: '12px', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#0284c7' }}>100%</div>
              <div style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 700, marginTop: '2px' }}>Local Dukaan Trust</div>
            </div>
          </div>
        </div>

        {/* 2. OUR MISSION: "SAVE ALL SHOPKEEPERS" */}
        <section style={{
          backgroundColor: '#ffffff',
          borderRadius: '20px',
          padding: '24px 20px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
          marginBottom: '28px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
            <span style={{ fontSize: '1.6rem' }}>🛡️</span>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 900, color: '#0f172a', letterSpacing: '-0.3px' }}>
                Hamara Mission: Save All Shopkeepers
              </h2>
              <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
                Kyun banaya gaya PackItOut?
              </div>
            </div>
          </div>

          <p style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.7, margin: '0 0 16px' }}>
            Badi corporate quick-commerce companies aur dark stores (Blinkit, Zepto wagairah) multi-crore investment ke bal par mohalle ke kirana dukaandaron ka business cheen rahi hain, aur customers se heavy surge v platform fees vasool karti hain.
          </p>

          <p style={{ fontSize: '0.92rem', color: '#334155', lineHeight: 1.7, margin: '0 0 18px' }}>
            <strong>PackItOut is standard ko badalta hai.</strong> Hum koi private warehouse ya dark store nahi chalate. Hum aapke gali-mohalle ke usi vishwasu dukaandar ko wo saari modern technology dete hain jo badi companies ke paas hai — wo bhi <strong>₹0 commission</strong> aur direct UPI payment ke saath!
          </p>

          {/* Comparison Table / Box */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '14px',
            marginTop: '16px',
          }}>
            <div style={{
              background: '#fef2f2',
              border: '1.5px solid #fecaca',
              borderRadius: '16px',
              padding: '16px',
            }}>
              <div style={{ fontWeight: 900, color: '#991b1b', fontSize: '0.92rem', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>❌</span> Dark Store Apps
              </div>
              <ul style={{ margin: 0, paddingLeft: '18px', color: '#7f1d1d', fontSize: '0.82rem', lineHeight: 1.6 }}>
                <li>Local dukaandaaron ka business khatam karna</li>
                <li>₹20-₹40 tak handling & surge charges</li>
                <li>Fake MRP discounts, hidden fees</li>
                <li>Shopkeeper se 20-30% high commission cut</li>
              </ul>
            </div>

            <div style={{
              background: '#f0fdf4',
              border: '1.5px solid #86efac',
              borderRadius: '16px',
              padding: '16px',
            }}>
              <div style={{ fontWeight: 900, color: '#166534', fontSize: '0.92rem', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>✅</span> The PackItOut Standard
              </div>
              <ul style={{ margin: 0, paddingLeft: '18px', color: '#14532d', fontSize: '0.82rem', lineHeight: 1.6 }}>
                <li>Local kirana aur dukaandar ki seedhi aamdani</li>
                <li>₹0 platform fee — real dukaan rate</li>
                <li>Parchi upload ya 1-tap cart se fast pickup</li>
                <li>100% direct UPI to shopkeeper</li>
              </ul>
            </div>
          </div>
        </section>

        {/* 3. PACKITOUT POWERFUL FEATURES */}
        <section style={{ marginBottom: '28px' }}>
          <div style={{ textAlign: 'center', marginBottom: '20px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 800, color: BRAND_GREEN, textTransform: 'uppercase', letterSpacing: '0.8px' }}>
              Built For Smart Shoppers & Local Dukaan
            </span>
            <h2 style={{ margin: '4px 0 0', fontSize: '1.35rem', fontWeight: 900, color: '#0f172a', letterSpacing: '-0.3px' }}>
              Hamare Powerful Features
            </h2>
          </div>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '14px',
          }}>
            {/* Feature 1 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #fee2e2, #fecaca)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                📝
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                Handwritten Parchi Upload
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Catalog dhoondhne ka samay nahi? Bas diary ya kaagaz par likhi parchi ki photo kheencho. Dukaandar pack karke bill generate kar dega!
              </p>
            </div>

            {/* Feature 2 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #dcfce7, #bbf7d0)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                ⚡
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                10-Min Fast Counter Pickup
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Dukaan par jaakar lambi line me khade rehne ki zaroorat nahi. Ghar se order do, dukaan par pouchte hi aapka samaan pehle se packed milega.
              </p>
            </div>

            {/* Feature 3 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #e0f2fe, #bae6fd)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                🧺
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                Shared Family Baskets
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Ghar ke sadasya ya roommates ek hi basket me milkar samaan add kar sakte hain. Ek link share karo aur sabka shopping list synchronize!
              </p>
            </div>

            {/* Feature 4 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                🪙
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                Loyalty Coins & Direct UPI
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Har order par kamao real Loyalty Coins aur agle order par instant discount pao. Payment seedha dukaandar ke QR/UPI par bina kisi gateway cut ke.
              </p>
            </div>

            {/* Feature 5 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #f3e8ff, #e9d5ff)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                📊
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                Dukaan POS & Digital Khata
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Shopkeepers ke liye super-fast billing software, inventory control, aur digital udhaar khata book — bilkul muft aur simple.
              </p>
            </div>

            {/* Feature 6 */}
            <div style={{
              background: '#ffffff',
              borderRadius: '18px',
              padding: '20px 18px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
            }}>
              <div style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #ccfbf1, #99f6e4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                marginBottom: '12px',
              }}>
                💬
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
                WhatsApp Direct Connect
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
                Aapke mohalle ke dukaandar ke saath seedha WhatsApp connect. Item replace karwana ho ya extra jodna ho, ek click me baat karein.
              </p>
            </div>
          </div>
        </section>

        {/* 4. FOUNDER & TEAM TOUCH (GORAKHPUR ROOTS) */}
        <section style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: '24px',
          padding: '28px 22px',
          color: '#ffffff',
          marginBottom: '28px',
          boxShadow: '0 12px 30px rgba(15, 23, 42, 0.15)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
            <div style={{
              width: '46px',
              height: '46px',
              borderRadius: '14px',
              background: 'rgba(34, 197, 94, 0.2)',
              border: '1.5px solid #22c55e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.4rem',
            }}>
              🤝
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#86efac', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                From Our Heart
              </div>
              <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 900, color: '#ffffff' }}>
                Founder &amp; Team Note
              </h2>
            </div>
          </div>

          <blockquote style={{
            margin: 0,
            fontSize: '0.94rem',
            color: '#cbd5e1',
            lineHeight: 1.7,
            fontStyle: 'italic',
            borderLeft: '3px solid #22c55e',
            paddingLeft: '14px',
          }}>
            &ldquo;Hum kisi corporate glass-tower se nahi, balki Gorakhpur (Uttar Pradesh) ki unhi galliyon aur dukaano se aate hain jahan subah se shaam tak mohalle ke dukaandar hamari har zaroorat poori karte hain. 
            Jab humne dekha ki badi VC-funded apps in dukaandaro ko piche chhod rahi hain, humne sankalp liya ki hum PackItOut ko ek aisa standard banayenge jo har dukaan ki aamdani aur vishwas ko bachaye. 
            PackItOut har us dukaandar aur customer ka platform hai jo local Bharat ke vishwas par vishwas rakhta hai.&rdquo;
          </blockquote>

          <div style={{ marginTop: '18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <div style={{ fontWeight: 900, color: '#f8fafc', fontSize: '0.95rem' }}>
                Team PackItOut
              </div>
              <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                Gorakhpur, Uttar Pradesh, Bharat 🇮🇳
              </div>
            </div>
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'rgba(255,255,255,0.08)',
              padding: '6px 12px',
              borderRadius: '999px',
              fontSize: '0.76rem',
              color: '#cbd5e1',
              fontWeight: 700,
            }}>
              <span>❤️ Made for India</span>
            </div>
          </div>
        </section>

        {/* 5. SHOPKEEPER ONBOARDING & CONTACT STRIP */}
        <section style={{
          background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)',
          borderRadius: '24px',
          padding: '26px 20px',
          border: '1.5px solid #86efac',
          textAlign: 'center',
          boxShadow: '0 8px 24px rgba(22, 163, 74, 0.12)',
          marginBottom: '20px',
        }}>
          <span style={{ fontSize: '2rem' }}>🏪</span>
          <h2 style={{ margin: '8px 0 6px', fontSize: '1.25rem', fontWeight: 900, color: '#065f46' }}>
            Kya Aapki Bhi Dukaan Hai?
          </h2>
          <p style={{ margin: '0 auto 16px', fontSize: '0.88rem', color: '#047857', maxWidth: '480px', lineHeight: 1.5, fontWeight: 600 }}>
            Aaj hi apni dukaan ko PackItOut se jodein. Free digital POS billing, online customer orders, aur 100% direct profit.
          </p>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '16px',
          }}>
            {/* Call Button */}
            <button
              type="button"
              onClick={handleCall}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '11px 20px',
                background: '#15803d',
                color: '#ffffff',
                border: 'none',
                borderRadius: '12px',
                fontWeight: 900,
                fontSize: '0.88rem',
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(21, 128, 61, 0.25)',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
              </svg>
              Call: {SUPPORT_PHONE}
            </button>

            {/* WhatsApp Button */}
            <button
              type="button"
              onClick={handleOpenWhatsApp}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '11px 20px',
                background: '#ffffff',
                color: '#15803d',
                border: '1.5px solid #16a34a',
                borderRadius: '12px',
                fontWeight: 900,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              💬 WhatsApp Us
            </button>
          </div>

          <div style={{ fontSize: '0.78rem', color: '#065f46', fontWeight: 700 }}>
            ⚡ 24 Hours ke andar dukaan verification aur setup!
          </div>
        </section>

        {/* 6. BOTTOM NAVIGATION ACTIONS */}
        <div style={{
          display: 'flex',
          justifyContent: 'center',
          gap: '12px',
          flexWrap: 'wrap',
          marginTop: '20px',
        }}>
          <button
            type="button"
            onClick={handleGoNearby}
            style={{
              padding: '10px 20px',
              background: '#0f172a',
              color: '#ffffff',
              border: 'none',
              borderRadius: '12px',
              fontWeight: 800,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            🏪 Explore Nearby Stores
          </button>
          <button
            type="button"
            onClick={handleGoShopping}
            style={{
              padding: '10px 20px',
              background: '#ffffff',
              color: '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: '12px',
              fontWeight: 800,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            🛒 Back to Home Feed
          </button>
        </div>

      </main>
    </div>
  );
}
