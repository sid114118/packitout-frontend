import React, { useState } from 'react';
import SubCategorySelect from './SubCategorySelect.jsx';
import { CANONICAL_CATEGORIES } from '../../utils/adminProductHelpers.js';

export default function ExtraCategoryTags({
  primaryCategory = '',
  primarySubCategory = '',
  extraCategories = [],
  extraSubCategories = [],
  onChangeExtraCategories,
  onChangeExtraSubCategories,
  categories = CANONICAL_CATEGORIES,
  products = [],
  disabled = false,
}) {
  const [pickCat, setPickCat] = useState('');
  const [pickSub, setPickSub] = useState('');

  const safeExtraCats = Array.isArray(extraCategories) ? extraCategories : [];
  const safeExtraSubs = Array.isArray(extraSubCategories) ? extraSubCategories : [];

  const handleAddExtraCategory = () => {
    const cat = String(pickCat || '').trim();
    const sub = String(pickSub || '').trim();
    if (!cat && !sub) return;

    if (
      cat &&
      cat.toLowerCase() !== String(primaryCategory || '').trim().toLowerCase() &&
      !safeExtraCats.some((c) => c.toLowerCase() === cat.toLowerCase())
    ) {
      onChangeExtraCategories([...safeExtraCats, cat]);
    }

    if (
      sub &&
      sub.toLowerCase() !== String(primarySubCategory || '').trim().toLowerCase() &&
      !safeExtraSubs.some((s) => s.toLowerCase() === sub.toLowerCase())
    ) {
      onChangeExtraSubCategories([...safeExtraSubs, sub]);
    }

    setPickCat('');
    setPickSub('');
  };

  const handleAddPrimarySubOnly = () => {
    const sub = String(pickSub || '').trim();
    if (!sub) return;
    if (
      sub.toLowerCase() !== String(primarySubCategory || '').trim().toLowerCase() &&
      !safeExtraSubs.some((s) => s.toLowerCase() === sub.toLowerCase())
    ) {
      onChangeExtraSubCategories([...safeExtraSubs, sub]);
    }
    setPickSub('');
  };

  const activeCategoryForSub = pickCat || primaryCategory;

  return (
    <div
      style={{
        padding: '10px 12px',
        backgroundColor: '#f8fafc',
        borderRadius: '10px',
        border: '1px solid #e2e8f0',
      }}
    >
      <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: '8px' }}>
        🏷️ Extra Categories &amp; Multiple Sub Categories (Optional — show this product in more than one place)
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <select
          value={pickCat}
          disabled={disabled}
          onChange={(e) => {
            setPickCat(e.target.value);
            setPickSub('');
          }}
          style={{ ...ctrlStyle, flex: '1 1 170px' }}
        >
          <option value="">
            {primaryCategory ? `Same Category (${primaryCategory})` : 'Pick Extra Category (Optional)'}
          </option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <div style={{ flex: '1 1 190px' }}>
          <SubCategorySelect
            category={activeCategoryForSub}
            value={pickSub}
            onChange={setPickSub}
            products={products}
            disabled={disabled}
            style={ctrlStyle}
            placeholder="Pick Extra Sub Category"
          />
        </div>

        <button
          type="button"
          disabled={disabled || (!pickCat && !pickSub)}
          onClick={pickCat ? handleAddExtraCategory : handleAddPrimarySubOnly}
          style={{
            padding: '8px 14px',
            borderRadius: '8px',
            border: 'none',
            backgroundColor: pickCat || pickSub ? '#0f766e' : '#cbd5e1',
            color: '#fff',
            fontWeight: 800,
            fontSize: '0.8rem',
            cursor: pickCat || pickSub ? 'pointer' : 'not-allowed',
            whiteSpace: 'nowrap',
          }}
        >
          + Add Tag
        </button>
      </div>

      {(safeExtraCats.length > 0 || safeExtraSubs.length > 0) && (
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
          {safeExtraCats.map((cat) => (
            <span
              key={`ec_${cat}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                borderRadius: '999px',
                backgroundColor: '#dbeafe',
                color: '#1e40af',
                fontSize: '0.76rem',
                fontWeight: 800,
              }}
            >
              <span>📁 {cat}</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeExtraCategories(safeExtraCats.filter((x) => x !== cat))}
                style={{ border: 'none', background: 'none', color: '#1e40af', cursor: 'pointer', fontWeight: 900, padding: 0 }}
              >
                ×
              </button>
            </span>
          ))}
          {safeExtraSubs.map((sub) => (
            <span
              key={`es_${sub}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                borderRadius: '999px',
                backgroundColor: '#dcfce7',
                color: '#166534',
                fontSize: '0.76rem',
                fontWeight: 800,
              }}
            >
              <span>🏷️ {sub}</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeExtraSubCategories(safeExtraSubs.filter((x) => x !== sub))}
                style={{ border: 'none', background: 'none', color: '#166534', cursor: 'pointer', fontWeight: 900, padding: 0 }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const ctrlStyle = {
  padding: '8px 10px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  fontSize: '0.84rem',
  width: '100%',
  boxSizing: 'border-box',
  backgroundColor: '#fff',
};
