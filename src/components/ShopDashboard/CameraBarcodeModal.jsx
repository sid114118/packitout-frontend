import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

const BARCODE_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
];

export default function CameraBarcodeModal({ open, onClose, onDetected }) {
  const scannerRef = useRef(null);
  const handledRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    onDetectedRef.current = onDetected;
    onCloseRef.current = onClose;
  }, [onDetected, onClose]);

  const stopScanner = async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (!inst) return;
    try {
      if (inst.isScanning) {
        await inst.stop();
      }
    } catch {
      /* ignore stop errors */
    }
    try {
      inst.clear();
    } catch {
      /* ignore clear errors */
    }
  };

  useEffect(() => {
    if (!open) {
      stopScanner();
      return;
    }

    let cancelled = false;
    handledRef.current = false;
    setErrorMsg('');
    setIsStarting(true);

    const start = async () => {
      try {
        const list = await Html5Qrcode.getCameras().catch(() => []);
        if (cancelled) return;
        setCameras(Array.isArray(list) ? list : []);

        const inst = new Html5Qrcode('shop-camera-barcode-reader', {
          formatsToSupport: BARCODE_FORMATS,
          verbose: false,
        });
        scannerRef.current = inst;

        let cameraConfig = { facingMode: 'environment' };
        if (selectedCameraId) {
          cameraConfig = selectedCameraId;
        } else if (Array.isArray(list) && list.length > 0) {
          const backCam = list.find(c => /back|rear|environment/i.test(c.label || ''));
          if (backCam) {
            cameraConfig = backCam.id;
            setSelectedCameraId(backCam.id);
          }
        }

        await inst.start(
          cameraConfig,
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const w = Math.min(Math.floor(viewfinderWidth * 0.85), 320);
              const h = Math.min(Math.floor(viewfinderHeight * 0.55), 180);
              return { width: Math.max(180, w), height: Math.max(110, h) };
            },
            aspectRatio: 1.5,
          },
          (decodedText) => {
            if (handledRef.current || cancelled) return;
            const code = String(decodedText || '').trim();
            if (!code) return;
            handledRef.current = true;
            stopScanner().finally(() => {
              onDetectedRef.current?.(code);
              onCloseRef.current?.();
            });
          },
          () => {
            /* ignore per-frame scan misses */
          }
        );
        if (!cancelled) setIsStarting(false);
      } catch (err) {
        if (cancelled) return;
        setIsStarting(false);
        const msg = String(err?.message || err || '');
        if (/permission|notallowed|denied/i.test(msg)) {
          setErrorMsg('Camera permission denied. Please allow camera access in browser/app settings and try again.');
        } else if (/notfound|no camera|requested device/i.test(msg)) {
          setErrorMsg('No camera detected on this device.');
        } else {
          setErrorMsg(msg || 'Could not start camera scanner.');
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      stopScanner();
    };
  }, [open, selectedCameraId]);

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        padding: '16px',
      }}
    >
      <div
        style={{
          backgroundColor: '#fff',
          borderRadius: '18px',
          width: '100%',
          maxWidth: '460px',
          overflow: 'hidden',
          boxShadow: '0 24px 48px rgba(0, 0, 0, 0.3)',
        }}
      >
        <div
          style={{
            backgroundColor: '#0f172a',
            color: '#fff',
            padding: '14px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <div style={{ fontWeight: 900, fontSize: '1rem' }}>📷 Camera Barcode Scanner</div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
              Point your phone camera at the product barcode
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              backgroundColor: 'rgba(255,255,255,0.14)',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              padding: '6px 10px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            ✕ Close
          </button>
        </div>

        <div style={{ padding: '16px' }}>
          {cameras.length > 1 && (
            <div style={{ marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
                Camera:
              </label>
              <select
                value={selectedCameraId}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                {cameras.map((cam, idx) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            id="shop-camera-barcode-reader"
            style={{
              width: '100%',
              minHeight: '250px',
              borderRadius: '12px',
              overflow: 'hidden',
              backgroundColor: '#020617',
              border: '2px solid #cbd5e1',
            }}
          />

          {isStarting && !errorMsg && (
            <div style={{ textAlign: 'center', padding: '10px 0 0', fontSize: '0.82rem', color: '#0284c7', fontWeight: 700 }}>
              ⏳ Starting camera...
            </div>
          )}

          {errorMsg && (
            <div
              style={{
                marginTop: '12px',
                padding: '10px 12px',
                borderRadius: '10px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '0.82rem',
                fontWeight: 700,
              }}
            >
              ⚠️ {errorMsg}
            </div>
          )}

          <div style={{ marginTop: '12px', fontSize: '0.75rem', color: '#64748b', textAlign: 'center', fontWeight: 600 }}>
            Supports EAN-13, EAN-8, UPC, Code-128 &amp; QR barcodes. Keep barcode steady inside the box.
          </div>
        </div>
      </div>
    </div>
  );
}
