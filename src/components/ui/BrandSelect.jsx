import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  extractBrandsFromProducts,
  findSimilarBrandSuggestion,
  normalizeBrandKey,
} from '../../utils/adminProductHelpers.js';

export default function BrandSelect({
  value = '',
  onChange,
  products = [],
  style = {},
  placeholder = 'Brand (e.g., Nestle)',
  required = false,
  disabled = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const containerRef = useRef(null);

  const brandEntries = useMemo(
    () => extractBrandsFromProducts(products),
    [products]
  );

  const trimmed = String(value || '').trim();

  const matches = useMemo(() => {
    if (!trimmed) return brandEntries.slice(0, 25);
    const lower = trimmed.toLowerCase();
    const normQuery = normalizeBrandKey(trimmed);

    const prefix = [];
    const wordMatch = [];
    const substr = [];

    for (const entry of brandEntries) {
      const nameLower = entry.name.toLowerCase();
      if (nameLower.startsWith(lower) || (normQuery && entry.normKey.startsWith(normQuery))) {
        prefix.push(entry);
      } else if (nameLower.split(/\s+/).some((w) => w.startsWith(lower))) {
        wordMatch.push(entry);
      } else if (nameLower.includes(lower) || (normQuery && entry.normKey.includes(normQuery))) {
        substr.push(entry);
      }
    }

    return [...prefix, ...wordMatch, ...substr].slice(0, 35);
  }, [brandEntries, trimmed]);

  const hasExactMatch = useMemo(
    () => Boolean(trimmed && brandEntries.some((b) => b.name === trimmed)),
    [brandEntries, trimmed]
  );

  const suggestion = useMemo(
    () => findSimilarBrandSuggestion(trimmed, brandEntries),
    [trimmed, brandEntries]
  );

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
        setHighlightIdx(-1);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const pickBrand = (brandName) => {
    onChange(brandName);
    setIsOpen(false);
    setHighlightIdx(-1);
  };

  const handleKeyDown = (e) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown') {
        setIsOpen(true);
        setHighlightIdx(0);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((prev) => (prev + 1 < matches.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) => (prev > 0 ? prev - 1 : matches.length - 1));
    } else if (e.key === 'Enter' && highlightIdx >= 0 && matches[highlightIdx]) {
      e.preventDefault();
      pickBrand(matches[highlightIdx].name);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setHighlightIdx(-1);
    }
  };

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      <input
        type="text"
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        value={value || ''}
        autoComplete="off"
        onFocus={() => setIsOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setIsOpen(true);
          setHighlightIdx(-1);
        }}
        onKeyDown={handleKeyDown}
        style={style}
      />

      {isOpen && !disabled && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            backgroundColor: '#fff',
            border: '1px solid #cbd5e1',
            borderRadius: '10px',
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
            maxHeight: '220px',
            overflowY: 'auto',
            zIndex: 60,
          }}
        >
          {matches.map((entry, idx) => {
            const isHighlighted = idx === highlightIdx;
            const isSelected = entry.name === trimmed;
            return (
              <button
                key={entry.name}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickBrand(entry.name);
                }}
                onMouseEnter={() => setHighlightIdx(idx)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 12px',
                  border: 'none',
                  borderBottom: '1px solid #f1f5f9',
                  backgroundColor: isHighlighted ? '#f0fdfa' : isSelected ? '#ecfdf5' : '#fff',
                  color: '#0f172a',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.84rem',
                  fontWeight: isSelected ? 800 : 600,
                }}
              >
                <span>{entry.name}</span>
                {entry.count > 0 && (
                  <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>
                    {entry.count}
                  </span>
                )}
              </button>
            );
          })}

          {trimmed && !hasExactMatch && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                pickBrand(trimmed);
              }}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: '9px 12px',
                border: 'none',
                backgroundColor: '#f8fafc',
                color: '#0f766e',
                cursor: 'pointer',
                fontSize: '0.82rem',
                fontWeight: 800,
              }}
            >
              + Use new brand "{trimmed}"
            </button>
          )}

          {matches.length === 0 && !trimmed && (
            <div style={{ padding: '10px 12px', fontSize: '0.8rem', color: '#64748b' }}>
              Type to search or add a brand
            </div>
          )}
        </div>
      )}

      {suggestion && !disabled && (
        <div style={{ marginTop: '4px' }}>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              pickBrand(suggestion.name);
            }}
            style={{
              padding: '3px 8px',
              borderRadius: '6px',
              border: '1px solid #fde68a',
              backgroundColor: '#fffbeb',
              color: '#92400e',
              fontSize: '0.74rem',
              fontWeight: 700,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            💡 Use existing "{suggestion.name}"?
          </button>
        </div>
      )}
    </div>
  );
}
