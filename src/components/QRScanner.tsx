import { useEffect, useRef } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { X, Camera } from 'lucide-react';
import { motion } from 'framer-motion';

interface Props {
  onScan: (code: string) => void;
  onClose: () => void;
}

export function QRScanner({ onScan, onClose }: Props) {
  const elementId = 'qr-scanner-region';
  const scannerRef = useRef<Html5Qrcode | null>(null);

  useEffect(() => {
    let active = true;
    const scanner = new Html5Qrcode(elementId);
    scannerRef.current = scanner;

    const start = async () => {
      try {
        const cameras = await Html5Qrcode.getCameras();
        if (!cameras || cameras.length === 0) {
          throw new Error('No camera found');
        }
        // Prefer back camera
        const backCam = cameras.find(c => /back|rear|environment/i.test(c.label)) || cameras[cameras.length - 1];

        await scanner.start(
          backCam.id,
          {
            fps: 10,
            qrbox: { width: 240, height: 240 },
            aspectRatio: 1,
          },
          (decodedText) => {
            if (!active) return;
            // Try to extract code from URL or use raw
            let code = decodedText.trim();
            try {
              const url = new URL(decodedText);
              const fromParam = url.searchParams.get('code');
              if (fromParam) code = fromParam;
            } catch {/* not a URL, use as-is */}

            active = false;
            scanner.stop().catch(() => {});
            onScan(code.toUpperCase());
          },
          () => {/* ignore scan errors */}
        );
      } catch (err: any) {
        console.error('QR scanner error:', err);
        alert('Camera access denied or unavailable.\nMake sure to allow camera permission.');
        onClose();
      }
    };

    start();

    return () => {
      active = false;
      if (scannerRef.current) {
        scannerRef.current.stop()
          .then(() => scannerRef.current?.clear())
          .catch(() => {});
      }
    };
  }, [onScan, onClose]);

  return (
    <div className="fixed inset-0 bg-black z-[60] flex flex-col">
      <div className="flex items-center justify-between p-4 border-b border-zinc-800 bg-zinc-950">
        <div className="flex items-center gap-x-3">
          <Camera className="w-5 h-5 text-emerald-400" />
          <div>
            <div className="font-semibold">Scan QR Code</div>
            <div className="text-xs text-zinc-400">Point your camera at the code</div>
          </div>
        </div>
        <button
          onClick={onClose}
          className="w-10 h-10 rounded-2xl bg-zinc-900 hover:bg-zinc-800 flex items-center justify-center"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 flex items-center justify-center bg-black overflow-hidden relative">
        <div id={elementId} className="w-full max-w-md" />

        {/* Corner brackets overlay */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="absolute inset-0 pointer-events-none flex items-center justify-center"
        >
          <div className="relative w-60 h-60">
            <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg"></div>
            <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg"></div>
            <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg"></div>
            <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-emerald-400 rounded-br-lg"></div>
          </div>
        </motion.div>
      </div>

      <div className="p-6 bg-zinc-950 text-center text-sm text-zinc-400">
        Looking for FileShare QR code…
      </div>
    </div>
  );
}
