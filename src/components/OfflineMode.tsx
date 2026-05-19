import { useState, useRef, useEffect, useCallback } from 'react';
import { X, WifiOff, QrCode, Camera, Send, Loader2, ShieldCheck, Zap, CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import QRCodeLib from 'qrcode';
import { toast } from 'sonner';
import { QRSignalingPeer } from '../lib/qrSignaling';
import { cn } from '../utils/cn';

interface Props {
  onClose: () => void;
}

type OfflineView = 'menu' | 'host-qr' | 'guest-scan-offer' | 'guest-answer-qr' | 'host-scan-answer' | 'connected';

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

interface TransferItem {
  id: string;
  name: string;
  size: number;
  mimeType?: string;
  bytesProcessed: number;
  progress: number;
  status: string;
  startedAt: number;
  blob?: Blob;
  hash?: string;
  hashOk?: boolean;
  relPath?: string;
}

export function OfflineMode({ onClose }: Props) {
  const [offlineView, setOfflineView] = useState<OfflineView>('menu');
  const [qrImage, setQrImage] = useState('');
  const [outgoing, setOutgoing] = useState<TransferItem[]>([]);
  const [incoming, setIncoming] = useState<TransferItem[]>([]);

  const peerRef = useRef<QRSignalingPeer | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const html5QrRef = useRef<any>(null);

  const generateQR = useCallback(async (data: string) => {
    try {
      const url = await QRCodeLib.toDataURL(data, {
        width: 360,
        margin: 2,
        errorCorrectionLevel: 'L',
        color: { dark: '#4f46e5', light: '#ffffff' },
      });
      setQrImage(url);
    } catch {
      toast.error('QR generation failed — SDP may be too large');
    }
  }, []);

  const createPeer = useCallback(() => {
    if (peerRef.current) peerRef.current.disconnect();

    const peer = new QRSignalingPeer({
      onStateChange: (_state) => { /* used internally */ },
      onOfferReady: async (qr) => {
        await generateQR(qr);
        setOfflineView('host-qr');
      },
      onAnswerReady: async (qr) => {
        await generateQR(qr);
        setOfflineView('guest-answer-qr');
      },
      onConnected: () => {
        setOfflineView('connected');
        toast.success('🔗 LAN P2P connected!', { description: 'No server — direct link' });
      },
      onDisconnected: () => {
        toast.info('Disconnected');
      },
      onError: (err) => toast.error(err),
      onMessage: () => {},
      onFileMeta: (meta) => {
        const item: TransferItem = {
          id: meta.transferId, name: meta.name, size: meta.size, mimeType: meta.mimeType,
          bytesProcessed: 0, progress: 0, status: 'receiving', startedAt: Date.now(),
          hash: meta.hash, relPath: meta.relPath,
        };
        setIncoming(prev => [...prev, item]);
        toast(`📥 ${meta.name}`, { description: `${formatBytes(meta.size)} via LAN` });
      },
      onFileChunk: (transferId, _index, data) => {
        setIncoming(prev => prev.map(t => {
          if (t.id !== transferId) return t;
          const newBytes = t.bytesProcessed + data.byteLength;
          return { ...t, bytesProcessed: newBytes, progress: t.size > 0 ? (newBytes / t.size) * 100 : 0 };
        }));
      },
      onFileDone: (transferId, hash) => {
        setIncoming(prev => prev.map(t =>
          t.id === transferId ? { ...t, status: 'done', hash } : t
        ));
        toast.success('✓ File received');
      },
      onFileCancel: (transferId) => {
        setIncoming(prev => prev.filter(t => t.id !== transferId));
      },
      onChat: (text, from) => toast(`💬 ${from}: ${text}`),
    });

    peerRef.current = peer;
    return peer;
  }, [generateQR]);

  // Host flow
  const handleHostCreate = async () => {
    createPeer();
    try {
      await peerRef.current!.createOffer();
    } catch {
      toast.error('Failed to create offer');
    }
  };

  // Guest flow
  const handleGuestScanOffer = async () => {
    setOfflineView('guest-scan-offer');
    startQRScanner(async (decodedText) => {
      stopQRScanner();
      createPeer();
      try {
        await peerRef.current!.handleOffer(decodedText);
      } catch (err: any) {
        toast.error(`Invalid QR: ${err.message}`);
      }
    });
  };

  // Host scans answer
  const handleHostScanAnswer = () => {
    setOfflineView('host-scan-answer');
    startQRScanner(async (decodedText) => {
      stopQRScanner();
      if (!peerRef.current) { toast.error('No connection'); return; }
      try {
        await peerRef.current.handleAnswer(decodedText);
      } catch (err: any) {
        toast.error(`Invalid answer: ${err.message}`);
      }
    });
  };

  // QR scanner
  const startQRScanner = useCallback(async (onScan: (text: string) => void) => {
    setScanning(true);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const scanner = new Html5Qrcode('offline-qr-region');
      html5QrRef.current = scanner;

      const cameras = await Html5Qrcode.getCameras();
      const backCam = cameras.find((c: any) => /back|rear|environment/i.test(c.label)) || cameras[cameras.length - 1];

      await scanner.start(
        backCam.id,
        { fps: 10, qrbox: { width: 280, height: 280 }, aspectRatio: 1 },
        (decodedText: string) => onScan(decodedText),
        () => { /* ignore */ }
      );
    } catch (err: any) {
      toast.error(`Camera error: ${err.message || 'Permission denied'}`);
      setScanning(false);
    }
  }, []);

  const stopQRScanner = useCallback(() => {
    setScanning(false);
    if (html5QrRef.current) {
      html5QrRef.current.stop().catch(() => {});
      html5QrRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopQRScanner();
      peerRef.current?.disconnect();
    };
  }, [stopQRScanner]);

  // Send files
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !peerRef.current?.isConnected()) return;

    for (const file of files) {
      const tid = 'off-' + Date.now() + Math.random().toString(36).slice(2, 6);
      setOutgoing(prev => [...prev, {
        id: tid, name: file.name, size: file.size, mimeType: file.type,
        bytesProcessed: 0, progress: 0, status: 'sending', startedAt: Date.now(),
      }]);

      try {
        await peerRef.current.sendFile(file);
        setOutgoing(prev => prev.map(t =>
          t.id === tid ? { ...t, status: 'done', progress: 100, bytesProcessed: file.size } : t
        ));
        toast.success(`Sent: ${file.name}`);
      } catch (err: any) {
        setOutgoing(prev => prev.map(t => t.id === tid ? { ...t, status: 'error' } : t));
        toast.error(`Failed: ${file.name}`);
      }
    }
    if (e.target) e.target.value = '';
  };

  const handleDisconnect = () => {
    stopQRScanner();
    peerRef.current?.disconnect();
    setOfflineView('menu');
    setQrImage('');
    setOutgoing([]);
    setIncoming([]);
  };

  return (
    <div className="fixed inset-0 bg-zinc-950 z-50 overflow-y-auto">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-lg">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-x-3">
            <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center">
              <WifiOff className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="font-semibold text-sm">Offline LAN Mode</div>
              <div className="text-[10px] text-zinc-500">QR handshake • Zero server • Zero internet</div>
            </div>
          </div>
          <button onClick={() => { handleDisconnect(); onClose(); }} className="w-9 h-9 rounded-xl bg-zinc-900 hover:bg-zinc-800 flex items-center justify-center">
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 py-8">
        <AnimatePresence mode="wait">
          {/* MENU */}
          {offlineView === 'menu' && (
            <motion.div key="menu" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-8">
              <div className="text-center">
                <div className="inline-flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-amber-500 via-orange-500 to-red-500 mb-6 shadow-2xl shadow-orange-500/30">
                  <Zap className="h-10 w-10 text-white" />
                </div>
                <h1 className="text-4xl font-bold tracking-tight mb-3">Truly Offline P2P</h1>
                <p className="text-zinc-400 max-w-md mx-auto">
                  Connect two devices by scanning QR codes back and forth. No WiFi internet, no server, no PeerJS.
                </p>
              </div>

              <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4 max-w-md mx-auto">
                <div className="text-xs uppercase tracking-widest text-zinc-500">How it works</div>
                <div className="space-y-3 text-sm text-zinc-300">
                  {[
                    { n: '1', text: <><strong>Sender</strong> generates a QR code (WebRTC offer)</> },
                    { n: '2', text: <><strong>Receiver</strong> scans it → generates an answer QR</> },
                    { n: '3', text: <><strong>Sender</strong> scans the answer → handshake complete!</> },
                  ].map(step => (
                    <div key={step.n} className="flex items-start gap-x-3">
                      <span className="w-6 h-6 rounded-full bg-indigo-500/20 text-indigo-400 flex items-center justify-center text-xs font-bold flex-shrink-0">{step.n}</span>
                      <span>{step.text}</span>
                    </div>
                  ))}
                  <div className="flex items-start gap-x-3">
                    <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </span>
                    <span>Both devices are now <strong className="text-emerald-400">directly connected</strong> via LAN</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-md mx-auto">
                <button onClick={handleHostCreate} className="h-32 bg-zinc-900 border border-zinc-700 hover:border-indigo-500/50 rounded-3xl p-6 flex flex-col items-center justify-center gap-y-3 transition-all group shadow-xl">
                  <QrCode className="w-10 h-10 text-indigo-400 group-hover:scale-110 transition-transform" />
                  <div>
                    <div className="font-semibold text-lg">I'm the Sender</div>
                    <div className="text-zinc-500 text-xs">Create offer QR code</div>
                  </div>
                </button>
                <button onClick={handleGuestScanOffer} className="h-32 bg-zinc-900 border border-zinc-700 hover:border-emerald-500/50 rounded-3xl p-6 flex flex-col items-center justify-center gap-y-3 transition-all group shadow-xl">
                  <Camera className="w-10 h-10 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <div>
                    <div className="font-semibold text-lg">I'm the Receiver</div>
                    <div className="text-zinc-500 text-xs">Scan offer + show answer</div>
                  </div>
                </button>
              </div>
            </motion.div>
          )}

          {/* HOST: SHOW OFFER QR */}
          {offlineView === 'host-qr' && (
            <motion.div key="host-qr" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-y-6">
              <div className="text-center">
                <div className="text-xs uppercase tracking-widest text-amber-400 mb-1">Step 1 of 2</div>
                <h2 className="text-3xl font-bold">Show this QR code</h2>
                <p className="text-zinc-400 mt-2">Let the other device scan it</p>
              </div>
              {qrImage && <div className="bg-white p-6 rounded-3xl shadow-2xl"><img src={qrImage} alt="Offer QR" className="w-72 h-72" /></div>}
              <div className="text-sm text-zinc-500 font-mono flex items-center gap-x-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" /> Waiting for answer...
              </div>
              <button onClick={handleHostScanAnswer} className="px-8 h-14 bg-indigo-500 hover:bg-indigo-400 text-white rounded-2xl font-semibold flex items-center gap-x-3 transition-colors shadow-xl shadow-indigo-500/20 text-lg">
                <Camera className="w-5 h-5" /> SCAN ANSWER QR
              </button>
              <button onClick={handleDisconnect} className="text-xs text-zinc-500 hover:text-red-400">Cancel</button>
            </motion.div>
          )}

          {/* GUEST: SCAN OFFER */}
          {offlineView === 'guest-scan-offer' && (
            <motion.div key="guest-scan" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-y-6">
              <div className="text-center">
                <div className="text-xs uppercase tracking-widest text-emerald-400 mb-1">Step 1 of 2</div>
                <h2 className="text-3xl font-bold">Scan the Sender's QR</h2>
                <p className="text-zinc-400 mt-2">Point your camera at the offer QR</p>
              </div>
              <div className="relative w-full max-w-md aspect-square rounded-3xl overflow-hidden border-4 border-zinc-800">
                <div id="offline-qr-region" className="w-full h-full" />
                {scanning && <ScanOverlay color="emerald" />}
              </div>
              <button onClick={() => { stopQRScanner(); handleDisconnect(); }} className="text-xs text-zinc-500 hover:text-red-400">Cancel</button>
            </motion.div>
          )}

          {/* GUEST: SHOW ANSWER QR */}
          {offlineView === 'guest-answer-qr' && (
            <motion.div key="guest-answer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-y-6">
              <div className="text-center">
                <div className="text-xs uppercase tracking-widest text-emerald-400 mb-1">Step 2 of 2</div>
                <h2 className="text-3xl font-bold">Show this Answer QR</h2>
                <p className="text-zinc-400 mt-2">Let the Sender scan it to complete the handshake</p>
              </div>
              {qrImage && <div className="bg-white p-6 rounded-3xl shadow-2xl"><img src={qrImage} alt="Answer QR" className="w-72 h-72" /></div>}
              <div className="text-sm text-zinc-500 font-mono flex items-center gap-x-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" /> Waiting for sender to scan...
              </div>
              <button onClick={handleDisconnect} className="text-xs text-zinc-500 hover:text-red-400">Cancel</button>
            </motion.div>
          )}

          {/* HOST: SCAN ANSWER */}
          {offlineView === 'host-scan-answer' && (
            <motion.div key="host-scan" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col items-center gap-y-6">
              <div className="text-center">
                <div className="text-xs uppercase tracking-widest text-amber-400 mb-1">Step 2 of 2</div>
                <h2 className="text-3xl font-bold">Scan the Answer QR</h2>
                <p className="text-zinc-400 mt-2">Point your camera at the receiver's answer</p>
              </div>
              <div className="relative w-full max-w-md aspect-square rounded-3xl overflow-hidden border-4 border-zinc-800">
                <div id="offline-qr-region" className="w-full h-full" />
                {scanning && <ScanOverlay color="amber" />}
              </div>
              <button onClick={() => { stopQRScanner(); handleDisconnect(); }} className="text-xs text-zinc-500 hover:text-red-400">Cancel</button>
            </motion.div>
          )}

          {/* CONNECTED */}
          {offlineView === 'connected' && (
            <motion.div key="connected" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-6">
              <div className="bg-zinc-900 border border-emerald-500/30 rounded-3xl p-5 flex items-center justify-between shadow-xl">
                <div className="flex items-center gap-x-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                    <Zap className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold flex items-center gap-x-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> LAN P2P Connected
                    </div>
                    <div className="text-xs text-zinc-500 font-mono">Direct connection • No server</div>
                  </div>
                </div>
                <button onClick={handleDisconnect} className="px-4 py-2 text-xs border border-zinc-700 rounded-2xl text-zinc-400 hover:text-red-400 hover:border-red-400/50 transition-colors">
                  Disconnect
                </button>
              </div>

              <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6 shadow-xl">
                <div className="flex items-center justify-between mb-4">
                  <div className="font-semibold">Send Files via LAN</div>
                  <div className="text-xs text-zinc-500 font-mono flex items-center gap-x-1"><ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> SHA-256</div>
                </div>
                <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelect} />
                <button onClick={() => fileInputRef.current?.click()} className="w-full h-14 border-2 border-dashed border-zinc-700 hover:border-indigo-500 rounded-2xl flex items-center justify-center gap-x-3 text-zinc-400 hover:text-white transition-colors">
                  <Send className="w-5 h-5" /> Select files to send
                </button>
              </div>

              {/* Transfers */}
              {outgoing.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs uppercase tracking-widest text-zinc-500 font-mono">Outgoing</div>
                  {outgoing.map(t => <TransferCard key={t.id} item={t} />)}
                </div>
              )}
              {incoming.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs uppercase tracking-widest text-zinc-500 font-mono">Incoming</div>
                  {incoming.map(t => <TransferCard key={t.id} item={t} />)}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

// Sub-components
function ScanOverlay({ color }: { color: 'emerald' | 'amber' }) {
  const borderColor = color === 'emerald' ? 'border-emerald-400' : 'border-amber-400';
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
      <div className="w-64 h-64 relative">
        <div className={`absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 ${borderColor} rounded-tl-lg`} />
        <div className={`absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 ${borderColor} rounded-tr-lg`} />
        <div className={`absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 ${borderColor} rounded-bl-lg`} />
        <div className={`absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 ${borderColor} rounded-br-lg`} />
      </div>
    </div>
  );
}

function TransferCard({ item }: { item: TransferItem }) {
  const isDone = item.status === 'done';
  const isError = item.status === 'error';
  const isOutgoing = item.id.startsWith('off-');

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 font-mono">
      <div className="flex justify-between items-center mb-2">
        <div className="text-sm font-sans font-medium truncate flex items-center gap-x-2">
          {item.name}
          {item.hashOk === true && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />}
        </div>
        <div className={cn("text-xs font-bold",
          isDone ? "text-emerald-400" : isError ? "text-red-400" : isOutgoing ? "text-indigo-400" : "text-emerald-400"
        )}>
          {isDone ? '✓ Done' : isError ? '✗ Error' : `${item.progress.toFixed(0)}%`}
        </div>
      </div>
      <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
        <div className={cn("h-full rounded-full transition-all",
          isDone ? "bg-emerald-400" : isError ? "bg-red-400" : "bg-indigo-500"
        )} style={{ width: `${item.progress}%` }} />
      </div>
      <div className="text-[10px] text-zinc-500 mt-1">{formatBytes(item.bytesProcessed)} / {formatBytes(item.size)}</div>
    </div>
  );
}
