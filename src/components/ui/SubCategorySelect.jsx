import React, { useState, useMemo, useEffect, useRef } from 'react';
import { getSubCategoriesForCategory } from '../../utils/adminProductHelpers.js';

const CUSTOM_SENTINEL = '__custom__';

export default function SubCategorySelect({
  category = '',
  value = '',
  onChange,
  products = [],
  style = {},
  placeholder = 'Select Sub Category',
  disabled = false,
}) {
  const options = useMemo(
    () => getSubCategoriesForCategory(category, products),
    [category, products]
  );

  const trimmedValue = String(value || '').trim();
  const matchedOption = useMemo(() => {
    if (!trimmedValue) return '';
    const lower = trimmedValue.toLowerCase();
    const norm = lower.replace(/[^a-z0-9]/g, '');
    return (
      options.find((opt) => opt.toLowerCase() === lower) ||
      options.find((opt) => opt.toLowerCase().replace(/[^a-z0-9]/g, '') === norm) ||
      ''
    );
  }, [options, trimmedValue]);

  const [customMode, setCustomMode] = useState(Boolean(trimmedValue && !matchedOption));
  const internalEditRef = useRef(false);

  // Sync mode only on external value/category changes (never interrupt active typing)
  useEffect(() => {
    if (internalEditRef.current) {
      internalEditRef.current = false;
      return;
    }
    setCustomMode(Boolean(trimmedValue && !matchedOption));
  }, [trimmedValue, matchedOption, category]);

  const handleSelectChange = (e) => {
    const next = e.target.value;
    if (next === CUSTOM_SENTINEL) {
      internalEditRef.current = true;
      setCustomMode(true);
      onChange('');
    } else {
      internalEditRef.current = false;
      setCustomMode(false);
      onChange(next);
    }
  };

  if (customMode) {
    return (
      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', width: '100%' }}>
        <input
          type="text"
          value={value || ''}
          disabled={disabled}
          autoFocus
          onChange={(e) => {
            internalEditRef.current = true;
            onChange(e.target.value);
          }}
          placeholder="Type new sub category..."
          style={{ ...style, flex: 1, minWidth: 0, marginBottom: 0 }}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            internalEditRef.current = false;
            setCustomMode(false);
            if (!matchedOption) onChange('');
          }}
          title="Back to subcategory list"
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            border: '1px solid #cbd5e1',
            backgroundColor: '#f1f5f9',
            color: '#334155',
            fontWeight: 700,
            fontSize: '0.78rem',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          ← List
        </button>
      </div>
    );
  }

  return (
    <select
      value={matchedOption || ''}
      disabled={disabled}
      onChange={handleSelectChange}
      style={style}
    >
      <option value="">
        {category ? placeholder : `${placeholder} (Select Category first)`}
      </option>
      {options.map((sub) => (
        <option key={sub} value={sub}>
          {sub}
        </option>
      ))}
      <option value={CUSTOM_SENTINEL}>+ Create Custom Sub Category...</option>
    </select>
  );
}
