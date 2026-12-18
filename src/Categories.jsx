import React, { useRef } from 'react';
import UploadParchi from './UploadParchi.jsx';
import { cdnImage, handleImageError } from './utils/cloudinaryUrl.js';

const TOP_PICKS = [
  { label: 'Dairy',       name: 'Dairy, Bread & Eggs', image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588887/packitout/categories/Dairy.png' },
  { label: 'Staples',     name: 'Atta & Rice',         image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588936/packitout/categories/Staples.png' },
  { label: 'Snacks',      name: 'Chips & Namkeen',     image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588921/packitout/categories/Snacks.png' },
  { label: 'Drinks',      name: 'Drinks & Juices',     image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588891/packitout/categories/Drinks.png' },
  { label: 'Bath & Body', name: 'Bath & Body',         image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588884/packitout/categories/Bath_Body.png' },
  { label: 'Pharma',      name: 'Health & Pharma',     image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588899/packitout/categories/health_pharma.png' },
];

export default function Categories({ onCategorySelect, searchQuery = "", onAddToCart, shopItems = [], children }) {
  const categoriesGridRef = useRef(null);

  const menuData = [
    {
      sectionTitle: "Daily Fresh & Staples",
      bgColor: "#f0fdf4",
      items: [
        { name: "Breakfast Cereals", icon: "🍅", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880955/packitout/categories/Breakfast_cereals.png", bgColor: "#fefce8" },
        { name: "Dairy, Bread & Eggs", icon: "🥛", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202789/packitout/categories/Dairy__Bread___Eggs.png", bgColor: "#f0f9ff" },
        { name: "Atta & Rice", icon: "🌾", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202730/packitout/categories/Atta___Rice.png", bgColor: "#fefce8" },
        { name: "Dals & Pulses", icon: "🥣", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202832/packitout/categories/Dals___Pulses.png", bgColor: "#fef2f2" },
        { name: "Oil, Ghee & Salt", icon: "🍶", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202857/packitout/categories/Oil__Ghee___Salt.png", bgColor:"#f0fdf4" },
        { name: "Dry Fruits & Cereals", icon: "🥜", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202840/packitout/categories/Dry_Fruits___Cereals.png", bgColor: "#f0f9ff" },
        { name: "Spices & Condiments", icon: "🌶️", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202881/packitout/categories/Spices___condiments.png", bgColor: "#fdf2f8" },
        { name: "Sauces & Spreads", icon: "🍯", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202873/packitout/categories/Sauces___Spreads.png", bgColor: "#f0fdf4" }
      ]
    },
    {
      sectionTitle: "Munchies & Refreshments",
      bgColor: "#fff7ed",
      items: [
        { name: "Chips & Namkeen", icon: "🥨", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880970/packitout/categories/chips_Namkeen.png", bgColor: "#fff7ed" },
        { name: "Drinks & Juices", icon: "🥤", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880979/packitout/categories/Drinks_Juices.png", bgColor: "#eff6ff" },
        { name: "Sweets & Chocolates", icon: "🍫", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779881154/packitout/categories/Sweets_Chocolates.png", bgColor: "#fdf2f8" },
        { name: "Ice Creams", icon: "🍦", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779881014/packitout/categories/Ice_Creams.png", bgColor: "#f0f9ff" },
        { name: "Tea & Coffee", icon: "☕", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779887235/packitout/categories/Tea_Coffee.png", bgColor: "#fefce8" },
        { name: "Instant Food", icon: "🍜", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779881027/packitout/categories/Instant_Food.png", bgColor: "#fef2f2" },
        { name: "Bakery & Biscuits", icon: "🍪", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880945/packitout/categories/Bakery_Biscuits.png", bgColor: "#fffbeb" },
        { name: "Healthy & Diet Snacks", icon: "🥑", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880989/packitout/categories/Healthy_Diet_Snacks.png", bgColor: "#f0fdf4" }
      ]
    },
    {
      sectionTitle: "Home, Health & Utilities",
      bgColor: "#f0f9ff",
      items: [
        { name: "Bath & Body", icon: "🧼", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202739/packitout/categories/Bath___Body.png", bgColor: "#f0f9ff" },
        { name: "Beauty & Grooming", icon: "🧴", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202745/packitout/categories/Beauty___Grooming.png", bgColor: "#fdf2f8" },
        { name: "Health & Pharma", icon: "💊", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202845/packitout/categories/Health___Pharma.png", bgColor: "#f0fdf4" },
        { name: "Cleaners & Repellents", icon: "🧽", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202751/packitout/categories/Cleaners___Repellents.png", bgColor: "#fefce8" },
        { name: "Baby Care", icon: "🍼", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779880927/packitout/categories/Baby_Care.png", bgColor: "#fdf2f8" },
        { name: "Pet Care", icon: "🐾", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779881048/packitout/categories/Pet_Care.png", bgColor: "#fff7ed" },
        { name: "Pooja Needs", icon: "🪔", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1779881125/packitout/categories/Pooja_Needs.png", bgColor: "#fffbeb" },
        { name: "Home & Office", icon: "🔋", image: "https://res.cloudinary.com/dj48tkcsw/image/upload/v1782202850/packitout/categories/Home___Office.png", bgColor: "#f1f5f9" }
      ]
    }
  ];

  const filteredMenuData = menuData.map(section => ({
    ...section,
    items: section.items.filter(item => item.name.toLowerCase().includes(searchQuery.toLowerCase()))
  })).filter(section => section.items.length > 0);

  return (
    // 🚀 FIX 1: Removed the 20px bottom padding here so it pulls the Feed closer
    <div style={{ backgroundColor: '#fafafa', paddingBottom: '0px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>

      {/* 🌟 QUICK CATEGORY STRIP (Directly below green Search Bar) */}
      {!searchQuery && (
        <div style={{ backgroundColor: '#ffffff', borderBottom: '1px solid #f1f5f9' }}>
          <div
            className="hide-scroll"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '14px',
              overflowX: 'auto',
              padding: '12px 15px 0',
              scrollbarWidth: 'none'
            }}
          >
            {/* Active "All" tab */}
            <button
              type="button"
              onClick={() => categoriesGridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="pio-press"
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                background: 'none',
                border: 'none',
                padding: '0 2px 10px',
                cursor: 'pointer',
                flexShrink: 0,
                minWidth: '54px',
                fontFamily: 'inherit'
              }}
            >
              <div style={{
                width: '48px',
                height: '48px',
                borderRadius: '14px',
                backgroundColor: '#f1f5f9',
                border: '1px solid #e2e8f0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0f172a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1.8" />
                  <rect x="14" y="3" width="7" height="7" rx="1.8" />
                  <rect x="3" y="14" width="7" height="7" rx="1.8" />
                  <rect x="14" y="14" width="7" height="7" rx="1.8" />
                </svg>
              </div>
              <span style={{
                marginTop: '6px',
                fontSize: '0.74rem',
                fontWeight: 800,
                color: '#0f172a',
                whiteSpace: 'nowrap'
              }}>
                All
              </span>
              <span style={{
                position: 'absolute',
                bottom: 0,
                left: '4px',
                right: '4px',
                height: '3px',
                borderRadius: '3px 3px 0 0',
                backgroundColor: '#0f172a'
              }} />
            </button>

            {/* Category quick-access tabs */}
            {TOP_PICKS.map(pick => (
              <button
                key={pick.name}
                type="button"
                onClick={() => onCategorySelect && onCategorySelect(pick.name)}
                className="pio-press"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  background: 'none',
                  border: 'none',
                  padding: '0 2px 10px',
                  cursor: 'pointer',
                  flexShrink: 0,
                  minWidth: '56px',
                  fontFamily: 'inherit'
                }}
              >
                <div style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '14px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '4px',
                  overflow: 'hidden'
                }}>
                  <img
                    src={cdnImage(pick.image, 160)}
                    alt={pick.label}
                    width="40"
                    height="40"
                    loading="eager"
                    decoding="async"
                    onError={handleImageError}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      mixBlendMode: 'multiply'
                    }}
                  />
                </div>
                <span style={{
                  marginTop: '6px',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  color: '#334155',
                  whiteSpace: 'nowrap'
                }}>
                  {pick.label}
                </span>
              </button>
            ))}
          </div>
          <style>{`.hide-scroll::-webkit-scrollbar { display: none; }`}</style>
        </div>
      )}

      <div style={{ padding: '14px 15px 10px' }}>

        <div style={{ marginBottom: '6px' }}>
          <UploadParchi onAddToCart={onAddToCart} shopItems={shopItems} />
        </div>

        {/* 🌟 SLOT: BETWEEN UPLOAD PARCHI AND DAILY FRESH & STAPLES */}
        {children && (
          <div style={{ marginBottom: '20px' }}>
            {children}
          </div>
        )}

        <div ref={categoriesGridRef}>
        {filteredMenuData.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: '#94a3b8' }}>
            <div style={{ fontSize: '3rem', marginBottom: '10px' }}>🔍</div>
            No categories found
          </div>
        ) : (
          filteredMenuData.map((section, sectionIndex) => (
            <div key={sectionIndex} style={{ marginBottom: sectionIndex === filteredMenuData.length - 1 ? '5px' : '30px' }}>

              <h3 style={{
                margin: '0 0 18px 4px',
                fontSize: '1.2rem',
                fontWeight: '800',
                color: '#0f172a',
                letterSpacing: '-0.3px'
              }}>
                {section.sectionTitle}
              </h3>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '14px 4px' }}>
                {section.items.map((item, itemIndex) => (
                  <div
                    key={itemIndex}
                    onClick={() => onCategorySelect && onCategorySelect(item.name)}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'pointer' }}
                  >

                    <div style={{
                      width: '100%',
                      maxWidth: '115px',
                      aspectRatio: '1 / 1',
                      backgroundColor: section.bgColor || '#f0fdf4',
                      borderRadius: '24px',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                      overflow: 'hidden',
                      marginBottom: '8px',
                      border: '1px solid rgba(0,0,0,0.05)'
                    }}>
                      {item.image ? (
                        <img
                          src={cdnImage(item.image, 280)}
                          alt={item.name}
                          loading="lazy"
                          decoding="async"
                          width="100"
                          height="100"
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: '2.5rem' }}>{item.icon}</span>
                      )}
                    </div>

                    <span style={{
                      fontSize: '0.78rem',
                      fontWeight: '700',
                      color: '#334155',
                      textAlign: 'center',
                      lineHeight: '1.2',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      width: '100%'
                    }}>
                      {item.name}
                    </span>

                  </div>
                ))}
              </div>
            </div>
          ))
        )}
        </div>
      </div>
    </div>
  );
}
