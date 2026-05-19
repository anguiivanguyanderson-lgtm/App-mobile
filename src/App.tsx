import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Send, Download, History, QrCode, Copy, X, Camera, Share2,
  Image as ImageIcon, Video, FileText, Smartphone, Laptop, CheckCircle2,
  Clock, Wifi, WifiOff, Loader2, Tablet, Sun, Moon, MessageCircle,
  ShieldCheck, ShieldAlert, FolderTree, Clipboard, Activity, Phone, PhoneCall,
  MonitorUp, Archive, Lock, Star, ChevronRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import JSZip from 'jszip';
import confetti from 'canvas-confetti';

import { cn } from './utils/cn';
import { usePeer, type HistoryEntry } from './hooks/usePeer';
import { useTheme } from './hooks/useTheme';
import { QRScanner } from './components/QRScanner';
import { ChatPanel } from './components/ChatPanel';
import { AnalyticsModal } from './components/AnalyticsModal';
import { MediaCallOverlay } from './components/MediaCallOverlay';
import { OfflineMode } from './components/OfflineMode';
import { useWakeLock } from './hooks/useWakeLock';
import type { IncomingTransfer, OutgoingTransfer, FileWithPath } from './lib/webrtc';
import { readDataTransferItems } from './lib/webrtc';

// ---------- Utils ----------
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatSpeed(bytes: number, startedAt: number): string {
  const seconds = Math.max(0.001, (Date.now() - startedAt) / 1000);
  const bps = bytes / seconds;
  if (bps < 1024) return `${bps.toFixed(0)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / 1024 / 1024).toFixed(2)} MB/s`;
}

function formatETA(bytesRemaining: number, bytesPerSec: number): string {
  if (bytesPerSec <= 0) return '--';
  const s = bytesRemaining / bytesPerSec;
  if (s < 60) return `${Math.ceil(s)}s left`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.floor(s % 60)}s left`;
}

function getFileIcon(type?: string) {
  if (type?.includes('image')) return <ImageIcon className="w-5 h-5 text-violet-400" />;
  if (type?.includes('video')) return <Video className="w-5 h-5 text-emerald-400" />;
  if (type?.includes('pdf')) return <FileText className="w-5 h-5 text-amber-400" />;
  if (type?.includes('zip') || type?.includes('compressed') || type?.includes('archive')) return <Archive className="w-5 h-5 text-amber-500" />;
  return <FileText className="w-5 h-5 text-zinc-400" />;
}

function getDeviceIcon(name: string) {
  const n = name.toLowerCase();
  if (n.includes('iphone') || n.includes('android phone') || n.includes('pixel') || n.includes('galaxy')) {
    return <Smartphone className="text-sky-400 w-8 h-8" />;
  }
  if (n.includes('ipad') || n.includes('tablet')) {
    return <Tablet className="text-fuchsia-400 w-8 h-8" />;
  }
  return <Laptop className="text-amber-400 w-8 h-8" />;
}

// ---------- Main App ----------
export default function FileShareApp() {
  const peer = usePeer();
  const { theme, toggle: toggleTheme } = useTheme();
  const wakeLock = useWakeLock();

  const [view, setView] = useState<'home' | 'room'>('home');
  const [joinCode, setJoinCode] = useState('');
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [activeTab, setActiveTab] = useState<'send' | 'receive' | 'chat' | 'history'>('send');
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [showFullQr, setShowFullQr] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showOfflineMode, setShowOfflineMode] = useState(false);
  const [customSecret, setCustomSecret] = useState('');
  const [speedLimitBps, setSpeedLimitBps] = useState(0);

  const [selectedFiles, setSelectedFiles] = useState<FileWithPath[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isBundlingZip, setIsBundlingZip] = useState(false);
  const [isDownloadingAllZip, setIsDownloadingAllZip] = useState(false);

  const [previewItem, setPreviewItem] = useState<{
    name: string;
    size: number;
    mimeType: string;
    url: string;
    hashOk?: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // -------- Auto-join via URL ?code=XXX --------
  useEffect(() => {
    if (view !== 'home') return;
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get('code');
    const secretParam = params.get('secret');
    if (codeParam && codeParam.length >= 4 && peer.status === 'idle') {
      window.history.replaceState({}, '', window.location.pathname);
      toast.info(`Auto-joining room ${codeParam.toUpperCase()}...`);
      peer.joinRoom(codeParam, secretParam || undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------- Generate QR code with URL --------
  useEffect(() => {
    if (peer.roomCode && peer.status === 'connected') {
      const shareUrl = `${window.location.origin}${window.location.pathname}?code=${peer.roomCode}${peer.secretKey && peer.secretKey !== peer.roomCode ? '&secret=' + peer.secretKey : ''}`;
      QRCode.toDataURL(shareUrl, {
        width: 320,
        margin: 2,
        color: theme === 'light'
          ? { dark: '#18181b', light: '#ffffff' }
          : { dark: '#4f46e5', light: '#ffffff' },
      }).then(setQrCodeUrl).catch(() => setQrCodeUrl(''));
    } else {
      setQrCodeUrl('');
    }
  }, [peer.roomCode, peer.status, peer.secretKey, theme]);

  // -------- Navigate to room view --------
  useEffect(() => {
    if (peer.status === 'connected' && view === 'home') {
      setView('room');
    }
  }, [peer.status, view]);

  // -------- Cleanup preview URLs --------
  useEffect(() => {
    return () => {
      if (previewItem?.url) URL.revokeObjectURL(previewItem.url);
    };
  }, [previewItem]);

  // -------- Auto-switch to receive tab on incoming --------
  useEffect(() => {
    if (peer.incoming.some(i => i.status === 'receiving')) {
      if (activeTab === 'send' && peer.outgoing.length === 0) {
        setActiveTab('receive');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer.incoming.length]);

  // -------- Wake Lock during transfers --------
  useEffect(() => {
    const hasActiveTransfer = peer.outgoing.some(t => t.status === 'sending') || peer.incoming.some(t => t.status === 'receiving');
    if (hasActiveTransfer && view === 'room') {
      wakeLock.request();
    } else {
      wakeLock.release();
    }
  }, [peer.outgoing, peer.incoming, view, wakeLock]);

  // -------- Check for all outgoing finished -> Confetti --------
  useEffect(() => {
    const active = peer.outgoing.filter(o => o.status === 'sending' || o.status === 'hashing').length;
    const done = peer.outgoing.filter(o => o.status === 'done').length;
    if (active === 0 && done > 0 && view === 'room') {
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.8 } });
    }
  }, [peer.outgoing, view]);

  // -------- Paste files from clipboard --------
  useEffect(() => {
    const handler = (e: ClipboardEvent) => {
      if (view !== 'room' || activeTab !== 'send') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: FileWithPath[] = [];
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push({ file: f });
        }
      }
      if (files.length > 0) {
        setSelectedFiles(prev => [...prev, ...files]);
        toast.success(`📋 ${files.length} file(s) from clipboard`);
      }
    };
    window.addEventListener('paste', handler);
    return () => window.removeEventListener('paste', handler);
  }, [view, activeTab]);

  const handleCreateRoom = async () => {
    await peer.createRoom(customSecret || undefined);
  };

  const handleJoinRoom = async (codeStr?: string, secretStr?: string) => {
    const c = codeStr || joinCode;
    const s = secretStr || customSecret;
    if (!c.trim()) {
      toast.error('Enter a room code');
      return;
    }
    await peer.joinRoom(c, s || undefined);
  };

  const handleLeave = () => {
    peer.leave();
    setView('home');
    setJoinCode('');
    setCustomSecret('');
    setQrCodeUrl('');
    setSelectedFiles([]);
    setActiveTab('send');
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success('Copied');
  };

  const shareRoom = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}?code=${peer.roomCode}${peer.secretKey && peer.secretKey !== peer.roomCode ? '&secret=' + peer.secretKey : ''}`;
    const shareData = {
      title: 'FileShare Secure Room',
      text: `Join my encrypted FileShare room: ${peer.roomCode}`,
      url: shareUrl,
    };

    if (navigator.share) {
      try { await navigator.share(shareData); } catch {/* noop */}
    } else {
      copyToClipboard(`${shareData.text}\n${shareUrl}`);
    }
  };

  // -------- Bundle files into ZIP before sending --------
  const handleBundleZipAndSend = async () => {
    if (selectedFiles.length === 0) return;
    setIsBundlingZip(true);
    toast.info('Bundling files into ZIP archive...');

    try {
      const zip = new JSZip();
      selectedFiles.forEach(f => {
        zip.file(f.relPath || f.file.name, f.file);
      });
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      const archiveFile = new File([blob], `FileShare_Archive_${peer.roomCode}_${Date.now().toString().slice(-4)}.zip`, { type: 'application/zip' });

      await peer.sendFiles([{ file: archiveFile }]);
      setSelectedFiles([]);
      toast.success('Archive created and sending!');
    } catch (err: any) {
      toast.error(`ZIP bundling failed: ${err.message}`);
    } finally {
      setIsBundlingZip(false);
    }
  };

  // -------- Download all received files as ZIP --------
  const handleDownloadAllZip = async () => {
    const doneFiles = peer.incoming.filter(i => i.status === 'done' && i.blob);
    if (doneFiles.length === 0) return;
    setIsDownloadingAllZip(true);
    toast.info('Zipping received files...');

    try {
      const zip = new JSZip();
      doneFiles.forEach(i => {
        zip.file(i.relPath || i.name, i.blob!);
      });
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = `FileShare_Received_${Date.now().toString().slice(-4)}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('Downloaded complete archive!');
      confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
    } catch (err: any) {
      toast.error(`Failed to zip received files: ${err.message}`);
    } finally {
      setIsDownloadingAllZip(false);
    }
  };

  // -------- File selection --------
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      const wrapped: FileWithPath[] = files.map(f => ({
        file: f,
        relPath: (f as any).webkitRelativePath || undefined,
      }));
      setSelectedFiles(prev => [...prev, ...wrapped]);
      toast.success(`${files.length} file(s) ready`);
    }
    if (e.target) e.target.value = '';
  };

  const removeSelectedFile = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    const items = e.dataTransfer.items;
    if (items && items.length > 0 && (items[0] as any).webkitGetAsEntry) {
      try {
        const filesWithPath = await readDataTransferItems(items);
        if (filesWithPath.length > 0) {
          setSelectedFiles(prev => [...prev, ...filesWithPath]);
          const hasFolder = filesWithPath.some(f => f.relPath);
          toast.success(`${filesWithPath.length} file(s) added${hasFolder ? ' (folder structure preserved)' : ''}`);
        }
        return;
      } catch {/* fallback */}
    }

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      setSelectedFiles(prev => [...prev, ...files.map(f => ({ file: f }))]);
      toast.success(`${files.length} file(s) added`);
    }
  };

  const handleSend = async () => {
    if (selectedFiles.length === 0) {
      toast.error('Select files first');
      return;
    }
    if (peer.peers.length === 0) {
      toast.error('Waiting for a peer to join…');
      return;
    }
    await peer.sendFiles(selectedFiles);
    setSelectedFiles([]);
  };

  const previewIncoming = (t: IncomingTransfer) => {
    if (!t.blob) {
      toast.info('File saved directly to disk');
      return;
    }
    if (previewItem?.url) URL.revokeObjectURL(previewItem.url);
    const url = URL.createObjectURL(t.blob);
    setPreviewItem({
      name: t.name,
      size: t.size,
      mimeType: t.mimeType,
      url,
      hashOk: t.hashOk,
    });
  };

  const previewHistory = (h: HistoryEntry) => {
    if (h.isSent) {
      toast.info("Sent files can't be previewed");
      return;
    }
    const match = peer.incoming.find(i => i.id === h.id && i.blob);
    if (match?.blob) {
      previewIncoming(match);
    } else {
      toast.info('File no longer in memory');
    }
  };

  const handleQrScanResult = useCallback((code: string) => {
    setShowQrScanner(false);
    setJoinCode(code);
    setTimeout(() => peer.joinRoom(code), 100);
  }, [peer]);

  const isConnected = peer.status === 'connected';
  const isConnecting = peer.status === 'connecting';
  const totalSelectedSize = selectedFiles.reduce((sum, f) => sum + f.file.size, 0);
  const doneIncomingBlobsCount = peer.incoming.filter(i => i.status === 'done' && i.blob).length;

  return (
    <div className="min-h-screen text-white overflow-hidden">
      {/* HEADER */}
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur-lg fixed w-full z-40 safe-top">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-x-3">
            <div className="h-9 w-9 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Send className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="font-semibold tracking-tighter text-2xl flex items-center gap-x-2">
                FileShare
                <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500/20 to-orange-500/20 border border-amber-500/30 text-[10px] uppercase font-bold text-amber-400">
                  v3 Ultimate
                </span>
              </div>
              <div className="text-[10px] text-zinc-500 -mt-1 flex items-center gap-x-2">
                <span className={cn(
                  "inline-block w-1.5 h-1.5 rounded-full",
                  isConnected ? "bg-emerald-400 animate-pulse" : "bg-zinc-600"
                )}></span>
                <span>REAL P2P</span>
                <span className="text-zinc-700">•</span>
                <span className="flex items-center gap-x-0.5 text-indigo-400 font-mono"><Lock className="w-2.5 h-2.5" /> AES-256</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-x-2 sm:gap-x-3">
            {view === 'room' && (
              <button
                onClick={() => setShowAnalytics(true)}
                className="flex items-center gap-x-1.5 px-3 sm:px-4 py-1.5 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-indigo-400 transition-colors"
                title="Speed & Latency Analytics"
              >
                <Activity className="w-4 h-4" />
                <span className="hidden sm:inline">Analytics</span>
                <span className="font-mono text-[10px] bg-indigo-500/20 px-1.5 py-0.5 rounded-md text-white">
                  {formatSpeed(peer.stats.uploadSpeed + peer.stats.downloadSpeed, Date.now() - 1000)}
                </span>
              </button>
            )}

            {view === 'room' && peer.roomCode && (
              <button
                onClick={() => copyToClipboard(peer.roomCode)}
                className="flex items-center gap-x-2 bg-zinc-900 hover:bg-zinc-800 transition-colors px-3 sm:px-4 py-1.5 rounded-2xl border border-zinc-700"
              >
                <div className="font-mono text-sm tracking-[2px] text-emerald-400 font-medium">{peer.roomCode}</div>
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
              </button>
            )}

            <button
              onClick={toggleTheme}
              className="w-10 h-10 flex items-center justify-center rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 transition-colors"
              title={theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-400" />}
            </button>

            {view === 'room' && (
              <button
                onClick={handleLeave}
                className="hidden sm:flex items-center gap-x-2 px-4 py-2 text-sm font-medium rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 transition-all"
              >
                <X className="w-4 h-4" /> Leave
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="pt-16 max-w-5xl mx-auto px-4 pb-24">
        <AnimatePresence mode="wait">
          {/* ---------- HOME VIEW ---------- */}
          {view === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="min-h-[calc(100vh-64px)] flex flex-col items-center justify-center py-12"
            >
              <div className="text-center max-w-md mx-auto mb-10">
                <div className="inline-flex h-24 w-24 items-center justify-center rounded-3xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 mb-8 shadow-2xl shadow-indigo-500/30">
                  <Send className="h-12 w-12 text-white" />
                </div>

                <h1 className="text-5xl sm:text-6xl font-bold tracking-tighter mb-4 bg-clip-text text-transparent bg-gradient-to-b from-white to-zinc-400">
                  Share instantly.
                </h1>
                <p className="text-lg sm:text-xl text-zinc-400">
                  AES-256 Encrypted P2P file transfers.<br />
                  No servers. No limits. No accounts.
                </p>
              </div>

              {/* CREATE / JOIN CARDS */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full max-w-xl mb-8">
                {/* CREATE */}
                <motion.div
                  whileHover={{ scale: 1.01 }}
                  className="bg-zinc-900 border border-zinc-700 rounded-3xl p-6 sm:p-8 flex flex-col justify-between transition-all relative overflow-hidden group shadow-xl"
                >
                  <div className="absolute inset-0 bg-[radial-gradient(#4f46e520_1px,transparent_1px)] [background-size:4px_4px]"></div>
                  <div className="relative z-10 flex items-center justify-between mb-6">
                    <div className="h-14 w-14 rounded-2xl bg-indigo-500/10 flex items-center justify-center group-hover:rotate-12 transition-transform border border-indigo-500/20">
                      <QrCode className="h-8 w-8 text-indigo-400" />
                    </div>
                    <span className="text-[11px] font-mono font-bold px-3 py-1 bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 rounded-full flex items-center gap-x-1">
                      <Lock className="w-3 h-3" /> E2E SECURE
                    </span>
                  </div>

                  <div className="relative z-10 mb-6">
                    <div className="text-2xl font-semibold mb-1">Create Room</div>
                    <div className="text-zinc-400 text-sm">Generate shareable code & QR</div>
                  </div>

                  <div className="relative z-10 space-y-3">
                    <div className="flex items-center gap-x-2 bg-zinc-950 border border-zinc-800 rounded-2xl px-3 py-1.5 focus-within:border-indigo-500 transition-colors">
                      <Lock className="w-4 h-4 text-zinc-500 flex-shrink-0" />
                      <input
                        type="text"
                        value={customSecret}
                        onChange={(e) => setCustomSecret(e.target.value)}
                        placeholder="Optional Secret Passkey..."
                        className="w-full bg-transparent text-sm focus:outline-none placeholder:text-zinc-600 font-mono"
                      />
                    </div>

                    <button
                      onClick={handleCreateRoom}
                      disabled={isConnecting}
                      className="w-full h-12 bg-indigo-500 hover:bg-indigo-400 text-white rounded-2xl font-semibold text-sm flex items-center justify-center gap-x-2 transition-colors disabled:opacity-50 shadow-lg shadow-indigo-500/20"
                    >
                      {isConnecting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-4 h-4" />}
                      CREATE ENCRYPTED ROOM
                    </button>
                  </div>
                </motion.div>

                {/* JOIN */}
                <motion.div
                  whileHover={{ scale: 1.01 }}
                  className="bg-zinc-900 border border-zinc-700 rounded-3xl p-6 sm:p-8 flex flex-col justify-between transition-all shadow-xl"
                >
                  <div className="flex items-center justify-between mb-6">
                    <div className="h-14 w-14 rounded-2xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                      <Smartphone className="h-8 w-8 text-emerald-400" />
                    </div>
                    <button
                      onClick={() => setShowQrScanner(true)}
                      className="px-4 py-2 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl flex items-center gap-x-2 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                      title="Scan QR code"
                    >
                      <Camera className="w-4 h-4" /> SCAN QR
                    </button>
                  </div>

                  <div className="mb-6">
                    <div className="text-2xl font-semibold mb-1">Join Room</div>
                    <div className="text-zinc-400 text-sm">Enter room code from peer</div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        onKeyDown={(e) => e.key === 'Enter' && handleJoinRoom()}
                        placeholder="XXXXXX"
                        maxLength={8}
                        className="flex-1 h-12 bg-zinc-950 border border-zinc-700 rounded-2xl px-4 text-center font-mono text-lg tracking-[4px] focus:border-emerald-400 focus:outline-none"
                      />
                    </div>
                    <button
                      onClick={() => handleJoinRoom()}
                      disabled={isConnecting || joinCode.length < 4}
                      className="w-full h-12 bg-emerald-500 text-black hover:bg-emerald-400 disabled:opacity-40 rounded-2xl font-semibold text-sm flex items-center justify-center gap-x-2 transition-colors shadow-lg shadow-emerald-500/20"
                    >
                      {isConnecting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Wifi className="w-4 h-4" />}
                      CONNECT
                    </button>
                  </div>
                </motion.div>
              </div>

              {/* RECENT ROOMS & SAVED DEVICES LOBBY */}
              {peer.recentRooms.length > 0 && (
                <div className="w-full max-w-xl mb-10 bg-zinc-900 border border-zinc-800 rounded-3xl p-6 shadow-xl">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-x-2 text-sm font-semibold text-zinc-300">
                      <Star className="w-4 h-4 text-amber-400" /> Recent Rooms & Saved Devices
                    </div>
                    <button
                      onClick={peer.clearRecentRooms}
                      className="text-xs text-zinc-500 hover:text-red-400 transition-colors"
                    >
                      CLEAR
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {peer.recentRooms.map((r) => (
                      <button
                        key={r.code + r.joinedAt}
                        onClick={() => handleJoinRoom(r.code, r.secretKey)}
                        disabled={isConnecting}
                        className="p-3 bg-zinc-950 border border-zinc-800/80 hover:border-indigo-500/50 rounded-2xl text-left transition-all flex flex-col justify-between group relative overflow-hidden"
                      >
                        <div className="flex items-center justify-between w-full mb-2">
                          <span className="font-mono text-xs font-bold text-emerald-400 tracking-wider">{r.code}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-indigo-400 transition-transform group-hover:translate-x-0.5" />
                        </div>
                        <div>
                          <div className="text-xs font-medium truncate text-zinc-200">{r.hostDevice || 'Peer Room'}</div>
                          <div className="text-[10px] text-zinc-500">{new Date(r.joinedAt).toLocaleDateString()}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {peer.status === 'error' && (
                <div className="text-red-400 text-sm mb-4">Connection failed. Please try again.</div>
              )}

              {/* OFFLINE LAN MODE BUTTON */}
              <div className="w-full max-w-xl mb-2">
                <button
                  onClick={() => setShowOfflineMode(true)}
                  className="w-full bg-zinc-900 border border-amber-500/30 hover:border-amber-500/60 rounded-3xl p-5 flex items-center gap-x-5 transition-all group shadow-xl"
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform shadow-lg shadow-amber-500/20">
                    <WifiOff className="w-6 h-6 text-white" />
                  </div>
                  <div className="text-left flex-1">
                    <div className="font-semibold flex items-center gap-x-2">
                      Offline LAN Mode
                      <span className="text-[9px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 font-mono font-bold">NEW</span>
                    </div>
                    <div className="text-xs text-zinc-500">Connect via QR codes • No internet needed • Pure LAN P2P</div>
                  </div>
                  <div className="text-amber-400 opacity-50 group-hover:opacity-100 group-hover:translate-x-1 transition-all">
                    <ChevronRight className="w-5 h-5" />
                  </div>
                </button>
              </div>

              <div className="mt-6 text-center">
                <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[11px] text-zinc-500 font-mono">
                  <div className="flex items-center gap-x-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    AES-256 E2EE
                  </div>
                  <div>VOICE/VIDEO CALLS</div>
                  <div>ZIP COMPRESSION</div>
                  <div>STREAM SAVER</div>
                  <div className="text-amber-400">OFFLINE LAN</div>
                </div>
              </div>
            </motion.div>
          )}

          {/* ---------- ROOM VIEW ---------- */}
          {view === 'room' && (
            <motion.div
              key="room"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="pt-6"
            >
              {/* STATUS BAR */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 px-1">
                <div>
                  <div className="flex items-center gap-x-3 flex-wrap">
                    <div className={cn(
                      "px-3 py-1 text-xs font-medium rounded-3xl flex items-center gap-x-1.5",
                      isConnected ? "bg-emerald-500/10 text-emerald-400" : isConnecting ? "bg-amber-500/10 text-amber-400" : "bg-red-500/10 text-red-400"
                    )}>
                      {isConnected && <div className="w-2 h-2 bg-emerald-400 rounded-full animate-ping"></div>}
                      {isConnecting && <Loader2 className="w-3 h-3 animate-spin" />}
                      {!isConnected && !isConnecting && <WifiOff className="w-3 h-3" />}
                      {isConnected ? 'P2P CONNECTED' : isConnecting ? 'CONNECTING…' : 'DISCONNECTED'}
                    </div>
                    <div className="text-zinc-400 text-sm font-mono flex items-center gap-x-2">
                      ROOM • <span className="font-bold text-white">{peer.roomCode}</span>
                    </div>
                  </div>
                  <div className="text-3xl sm:text-4xl font-semibold tracking-tighter mt-1">Transfer Center</div>
                </div>

                <div className="flex items-center gap-x-2 flex-wrap sm:flex-nowrap">
                  <button
                    onClick={shareRoom}
                    className="flex items-center gap-x-2 px-4 h-10 bg-zinc-900 hover:bg-zinc-800 rounded-2xl border border-zinc-700 text-sm font-medium transition-colors"
                    title="Share room link"
                  >
                    <Share2 className="w-4 h-4" /> Share
                  </button>
                  {qrCodeUrl && (
                    <button
                      onClick={() => setShowFullQr(true)}
                      className="flex items-center justify-center w-10 h-10 bg-zinc-900 hover:bg-zinc-800 rounded-2xl border border-zinc-700 transition-colors"
                      title="Show QR"
                    >
                      <QrCode className="w-5 h-5" />
                    </button>
                  )}
                  <div className="bg-zinc-900 text-xs px-4 h-10 rounded-2xl flex items-center gap-x-2 border border-zinc-700">
                    <CheckCircle2 className={cn("w-4 h-4", peer.peers.length > 0 ? "text-emerald-400" : "text-zinc-500")} />
                    <span>{peer.peers.length}</span>
                  </div>
                </div>
              </div>

              {/* QR BANNER (when no peers yet) */}
              {peer.peers.length === 0 && qrCodeUrl && (
                <div className="mb-8 bg-gradient-to-br from-zinc-900 to-zinc-900/50 border border-zinc-800 rounded-3xl p-6 flex flex-col sm:flex-row items-center gap-6 shadow-2xl">
                  <img src={qrCodeUrl} alt="QR Code" className="w-44 h-44 rounded-2xl bg-white p-2 flex-shrink-0 shadow-lg" />
                  <div className="flex-1 text-center sm:text-left">
                    <div className="text-xs uppercase tracking-widest text-zinc-500 mb-2">Share with another device</div>
                    <div className="text-5xl font-mono font-bold tracking-[6px] mb-3 text-white">{peer.roomCode}</div>
                    <div className="text-zinc-400 text-sm mb-4">
                      Scan the QR or enter the code on another device to connect instantly via WebRTC.
                    </div>
                    <div className="flex items-center gap-x-2 justify-center sm:justify-start flex-wrap">
                      <button
                        onClick={() => copyToClipboard(peer.roomCode)}
                        className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold rounded-3xl flex items-center gap-x-2 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" /> COPY CODE
                      </button>
                      <button
                        onClick={shareRoom}
                        className="px-4 py-2 bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold rounded-3xl flex items-center gap-x-2 transition-colors shadow-lg shadow-indigo-500/20"
                      >
                        <Share2 className="w-3.5 h-3.5" /> SHARE LINK
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* CONNECTED PEERS & MEDIA CALL BUTTONS */}
              {peer.peers.length > 0 && (
                <div className="mb-6">
                  <div className="text-xs uppercase tracking-widest text-zinc-500 mb-3 px-1">CONNECTED PEERS</div>
                  <div className="flex gap-3 overflow-x-auto pb-2 snap-x">
                    {peer.peers.map((device) => (
                      <div key={device.connId} className="snap-start bg-zinc-900 border border-zinc-800 rounded-3xl p-4 min-w-[240px] flex-shrink-0 flex items-center justify-between group shadow-lg">
                        <div className="flex items-center gap-x-3 min-w-0 pr-2">
                          {getDeviceIcon(device.deviceName)}
                          <div className="min-w-0">
                            <div className="font-medium text-sm truncate">{device.deviceName}</div>
                            <div className="text-emerald-400 text-xs flex items-center gap-x-2 font-mono">
                              <span className="inline-block w-1.5 h-1.5 bg-current rounded-full animate-pulse"></span>
                              <span>online</span>
                              <span className="text-zinc-600">•</span>
                              <span className="text-sky-400 font-mono">{device.pingMs || '<1'}ms</span>
                            </div>
                          </div>
                        </div>

                        {/* Audio / Video / Screen Call buttons */}
                        <div className="flex items-center gap-x-1">
                          <button
                            onClick={() => peer.startCall(device.connId, 'audio')}
                            className="p-2 bg-zinc-800 hover:bg-indigo-500 hover:text-white rounded-xl text-zinc-400 transition-colors"
                            title="Start Audio Call"
                          >
                            <Phone className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => peer.startCall(device.connId, 'video')}
                            className="p-2 bg-zinc-800 hover:bg-indigo-500 hover:text-white rounded-xl text-zinc-400 transition-colors"
                            title="Start Video Call"
                          >
                            <Video className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => peer.startCall(device.connId, 'screen')}
                            className="p-2 bg-zinc-800 hover:bg-amber-500 hover:text-white rounded-xl text-zinc-400 transition-colors"
                            title="Share Screen"
                          >
                            <MonitorUp className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TABS */}
              <div className="flex border-b border-zinc-800 mb-6 overflow-x-auto">
                {([
                  { key: 'send' as const, label: 'Send', icon: Send, badge: 0 },
                  { key: 'receive' as const, label: 'Receive', icon: Download, badge: peer.incoming.filter(i => i.status === 'receiving' || i.status === 'paused').length },
                  { key: 'chat' as const, label: 'Chat', icon: MessageCircle, badge: peer.chat.filter(c => !c.isMine).length },
                  { key: 'history' as const, label: 'History', icon: History, badge: 0 },
                ]).map(({ key, label, icon: Icon, badge }) => (
                  <button
                    key={key}
                    onClick={() => setActiveTab(key as any)}
                    className={cn(
                      "px-4 sm:px-6 py-4 text-sm font-medium transition-all border-b-2 flex-1 flex items-center justify-center gap-x-2 relative whitespace-nowrap",
                      activeTab === key ? "border-indigo-500 text-white" : "border-transparent text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="hidden sm:inline">{label}</span>
                    {badge > 0 && (
                      <span className="bg-indigo-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px]">
                        {badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* SEND TAB */}
              {activeTab === 'send' && (
                <div className="space-y-6">
                  <div
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={cn(
                      "file-drop-zone border-2 border-dashed h-56 rounded-3xl flex flex-col items-center justify-center cursor-pointer transition-all px-4 text-center",
                      isDragging ? "border-indigo-400 bg-indigo-500/5 scale-[1.01]" : "border-zinc-700 hover:border-zinc-600 bg-zinc-900/50"
                    )}
                  >
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelect} />
                    {/* @ts-expect-error - non standard webkit attribute */}
                    <input ref={folderInputRef} type="file" webkitdirectory="" directory="" multiple className="hidden" onChange={handleFileSelect} />
                    <div className="w-14 h-14 rounded-2xl bg-zinc-800 flex items-center justify-center mb-4 border border-zinc-700 shadow-md">
                      <Send className="w-7 h-7 text-zinc-400" />
                    </div>
                    <div className="text-lg font-medium mb-1">Drop files or folders here</div>
                    <div className="text-zinc-400 text-sm">Any file • Unlimited size • AES-256 Encrypted</div>
                    <div className="text-zinc-500 text-xs mt-2 hidden sm:block">💡 Tip: paste images with Ctrl+V</div>
                  </div>

                  {/* Quick actions */}
                  <div className="flex gap-2 flex-wrap justify-between items-center">
                    <div className="flex gap-2 flex-wrap">
                      <button onClick={() => fileInputRef.current?.click()} className="px-4 py-2 text-xs bg-zinc-900 border border-zinc-700 rounded-2xl hover:bg-zinc-800 flex items-center gap-x-2 transition-colors">
                        <FileText className="w-3.5 h-3.5" /> Browse Files
                      </button>
                      <button onClick={() => folderInputRef.current?.click()} className="px-4 py-2 text-xs bg-zinc-900 border border-zinc-700 rounded-2xl hover:bg-zinc-800 flex items-center gap-x-2 transition-colors">
                        <FolderTree className="w-3.5 h-3.5" /> Browse Folder
                      </button>
                      <div className="px-4 py-2 text-xs bg-zinc-900/50 border border-zinc-800 rounded-2xl flex items-center gap-x-2 text-zinc-500">
                        <Clipboard className="w-3.5 h-3.5" /> Ctrl+V Paste
                      </div>
                    </div>

                    {selectedFiles.length > 1 && (
                      <button
                        onClick={handleBundleZipAndSend}
                        disabled={isBundlingZip || peer.peers.length === 0}
                        className="px-4 py-2 text-xs bg-amber-500 hover:bg-amber-400 text-black font-semibold rounded-2xl flex items-center gap-x-2 transition-colors disabled:opacity-50 shadow-md shadow-amber-500/20"
                      >
                        {isBundlingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                        Bundle as single ZIP & Send
                      </button>
                    )}
                  </div>

                  {/* SELECTED FILES */}
                  {selectedFiles.length > 0 && (
                    <div className="bg-zinc-900 rounded-3xl p-6 border border-zinc-800 shadow-xl">
                      <div className="flex justify-between items-center mb-4">
                        <div>
                          <div className="font-medium text-lg">Ready to send ({selectedFiles.length})</div>
                          <div className="text-xs text-zinc-500 mt-0.5">{formatBytes(totalSelectedSize)} total</div>
                        </div>
                        <button onClick={() => setSelectedFiles([])} className="text-xs text-red-400 hover:text-red-300 transition-colors font-medium">
                          CLEAR ALL
                        </button>
                      </div>

                      <div className="space-y-2 max-h-[260px] overflow-auto pr-1">
                        {selectedFiles.map((item, index) => (
                          <div key={index} className="flex items-center justify-between bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 group shadow-sm">
                            <div className="flex items-center gap-x-3 min-w-0">
                              {getFileIcon(item.file.type)}
                              <div className="overflow-hidden">
                                <div className="font-medium text-sm truncate">{item.relPath || item.file.name}</div>
                                <div className="text-xs text-zinc-500 font-mono">{formatBytes(item.file.size)}</div>
                              </div>
                            </div>
                            <button onClick={() => removeSelectedFile(index)} className="opacity-40 group-hover:opacity-100 transition-all p-2 hover:bg-red-500/10 hover:text-red-400 rounded-xl flex-shrink-0">
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <button
                        onClick={handleSend}
                        disabled={peer.peers.length === 0}
                        className="mt-5 w-full h-14 bg-indigo-500 hover:bg-indigo-400 text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-x-3 transition-colors disabled:opacity-50 shadow-xl shadow-indigo-500/20"
                      >
                        <Send className="w-5 h-5" />
                        SEND TO {peer.peers.length} PEER{peer.peers.length !== 1 ? 'S' : ''}
                      </button>
                    </div>
                  )}

                  {/* OUTGOING TRANSFERS */}
                  {peer.outgoing.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between text-xs uppercase tracking-widest text-zinc-500 mb-4 px-2 font-mono">
                        <div>Outgoing Transfers</div>
                        <div className="text-emerald-400 flex items-center gap-x-1.5"><span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> LIVE</div>
                      </div>
                      <div className="space-y-3">
                        {peer.outgoing.map((t) => (
                          <OutgoingCard
                            key={t.id}
                            transfer={t}
                            onCancel={() => peer.cancelOutgoing(t.id)}
                            onPause={() => peer.pauseOutgoing(t.id)}
                            onResume={() => peer.resumeOutgoing(t.id)}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* RECEIVE TAB */}
              {activeTab === 'receive' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between mb-4 px-1">
                    <div>
                      <div className="text-emerald-400 text-xs font-mono mb-1 flex items-center gap-x-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                        INCOMING STATION
                      </div>
                      <div className="text-3xl font-semibold tracking-tight">Received Files</div>
                    </div>

                    {doneIncomingBlobsCount > 1 && (
                      <button
                        onClick={handleDownloadAllZip}
                        disabled={isDownloadingAllZip}
                        className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold rounded-2xl flex items-center gap-x-2 text-sm transition-colors shadow-lg shadow-emerald-500/20 disabled:opacity-50"
                      >
                        {isDownloadingAllZip ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                        Download All as ZIP
                      </button>
                    )}
                  </div>

                  {peer.incoming.length > 0 ? (
                    <div className="space-y-3">
                      {peer.incoming.map((t) => (
                        <IncomingCard
                          key={t.id}
                          transfer={t}
                          onDownload={() => peer.downloadIncoming(t.id)}
                          onPreview={() => previewIncoming(t)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="bg-zinc-900 border border-dashed border-zinc-700 rounded-3xl h-72 flex flex-col items-center justify-center px-4 text-center shadow-lg">
                      <div className="w-16 h-16 rounded-3xl bg-zinc-800 flex items-center justify-center mb-4 border border-zinc-700">
                        <Download className="h-8 w-8 text-zinc-500" />
                      </div>
                      <div className="text-zinc-300 font-medium mb-1">Waiting for incoming transfers...</div>
                      <div className="text-xs text-zinc-500 max-w-[280px]">
                        Files will stream securely over encrypted WebRTC DataChannels.
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* CHAT TAB */}
              {activeTab === 'chat' && (
                <ChatPanel
                  messages={peer.chat}
                  onSend={peer.sendChat}
                  disabled={peer.peers.length === 0}
                />
              )}

              {/* HISTORY TAB */}
              {activeTab === 'history' && (
                <div>
                  <div className="flex items-center justify-between mb-6 px-1">
                    <div className="text-3xl font-semibold tracking-tight">Transfer Log</div>
                    {peer.history.length > 0 && (
                      <button onClick={peer.clearHistory} className="text-xs text-zinc-400 hover:text-red-400 transition-colors font-medium">
                        CLEAR ALL
                      </button>
                    )}
                  </div>

                  {peer.history.length > 0 ? (
                    <div className="space-y-2">
                      {peer.history.map((h) => (
                        <div key={h.id} onClick={() => previewHistory(h)} className="bg-zinc-900 hover:bg-zinc-800/70 border border-zinc-800 px-5 py-4 rounded-3xl flex items-center gap-x-4 cursor-pointer transition-all group shadow-md">
                          {getFileIcon(h.mimeType)}
                          <div className="flex-1 min-w-0">
                            <div className="flex justify-between items-baseline gap-3">
                              <div className="font-medium truncate text-sm flex items-center gap-x-2">
                                {h.name}
                                {h.hashOk === true && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />}
                                {h.hashOk === false && <ShieldAlert className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />}
                              </div>
                              <div className={cn("text-[10px] px-2.5 py-0.5 rounded-full flex-shrink-0 font-mono font-bold", h.isSent ? "bg-indigo-500/10 text-indigo-400" : "bg-teal-500/10 text-teal-400")}>
                                {h.isSent ? 'SENT' : 'RECEIVED'}
                              </div>
                            </div>
                            <div className="flex justify-between text-xs mt-1.5 text-zinc-400 font-mono">
                              <div className="truncate pr-3">{formatBytes(h.size)} • {h.peerName}</div>
                              <div className="flex items-center gap-x-1 flex-shrink-0">
                                <Clock className="w-3 h-3" />
                                {new Date(h.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="h-72 flex items-center justify-center text-center">
                      <div>
                        <History className="mx-auto mb-6 text-zinc-700 h-12 w-12" />
                        <div className="text-xl text-zinc-400">No transfers yet</div>
                        <div className="text-sm text-zinc-500 mt-2">Your transfer history will appear here</div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* MODALS & OVERLAYS */}
      {showQrScanner && <QRScanner onScan={handleQrScanResult} onClose={() => setShowQrScanner(false)} />}
      {showOfflineMode && <OfflineMode onClose={() => setShowOfflineMode(false)} />}
      {showAnalytics && <AnalyticsModal stats={peer.stats} peers={peer.peers} speedLimitBps={speedLimitBps} onSetSpeedLimit={(bps) => { setSpeedLimitBps(bps); peer.setSpeedLimit(bps); }} onClose={() => setShowAnalytics(false)} />}
      <MediaCallOverlay streamInfo={peer.callStream} onEndCall={peer.endCall} />

      {/* INCOMING CALL PROMPT */}
      <AnimatePresence>
        {peer.incomingCall && (
          <motion.div initial={{ opacity: 0, scale: 0.9, y: 50 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 50 }} className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 bg-zinc-900 border border-zinc-800 p-5 rounded-3xl shadow-2xl flex items-center gap-x-5 w-full max-w-md">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 flex items-center justify-center animate-bounce border border-indigo-500/20 flex-shrink-0">
              <PhoneCall className="w-6 h-6 text-indigo-400" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold truncate">{peer.incomingCall.fromDevice}</div>
              <div className="text-xs text-zinc-400">Incoming {peer.incomingCall.callType} call...</div>
            </div>
            <div className="flex items-center gap-x-2">
              <button onClick={() => peer.startCall(peer.incomingCall!.peerId, peer.incomingCall!.callType)} className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs rounded-2xl transition-colors shadow-lg shadow-emerald-500/20">
                Answer
              </button>
              <button onClick={peer.endCall} className="px-4 py-2 bg-zinc-800 hover:bg-red-500 hover:text-white text-zinc-300 font-semibold text-xs rounded-2xl transition-colors">
                Decline
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* FULLSCREEN QR */}
      <AnimatePresence>
        {showFullQr && qrCodeUrl && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowFullQr(false)} className="fixed inset-0 bg-black/95 z-50 flex flex-col items-center justify-center p-6 backdrop-blur-md">
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="bg-white p-6 rounded-3xl shadow-2xl">
              <img src={qrCodeUrl} alt="Room QR" className="w-72 h-72" />
            </motion.div>
            <div className="text-5xl font-mono font-bold tracking-[8px] mt-8 text-white">{peer.roomCode}</div>
            <div className="text-zinc-400 mt-4 text-sm font-mono">Tap anywhere to close</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* PREVIEW MODAL */}
      <AnimatePresence>
        {previewItem && (
          <div className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 backdrop-blur-md" onClick={() => { if (previewItem.url) URL.revokeObjectURL(previewItem.url); setPreviewItem(null); }}>
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="bg-zinc-900 border border-zinc-800 w-full max-w-3xl rounded-3xl overflow-hidden shadow-2xl" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-4 border-b border-zinc-800 flex justify-between items-center bg-zinc-950">
                <div className="flex items-center gap-x-3 min-w-0">
                  {getFileIcon(previewItem.mimeType)}
                  <div className="font-medium truncate text-sm">{previewItem.name}</div>
                  {previewItem.hashOk === true && <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />}
                </div>
                <button onClick={() => { if (previewItem.url) URL.revokeObjectURL(previewItem.url); setPreviewItem(null); }} className="w-8 h-8 rounded-xl bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center text-zinc-400 hover:text-white transition-colors ml-3">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-8 bg-black flex items-center justify-center min-h-[420px]">
                {previewItem.mimeType.startsWith('image/') ? (
                  <img src={previewItem.url} alt={previewItem.name} className="max-h-[560px] max-w-full object-contain rounded-xl shadow-2xl" />
                ) : previewItem.mimeType.startsWith('video/') ? (
                  <video src={previewItem.url} controls autoPlay className="max-h-[560px] max-w-full rounded-2xl shadow-2xl bg-zinc-950" />
                ) : previewItem.mimeType.startsWith('audio/') ? (
                  <audio src={previewItem.url} controls autoPlay className="w-full max-w-md" />
                ) : previewItem.mimeType === 'application/pdf' ? (
                  <iframe src={previewItem.url} className="w-full h-[560px] rounded-2xl bg-white shadow-2xl" title={previewItem.name} />
                ) : (
                  <div className="text-center">
                    <div className="mx-auto w-20 h-20 rounded-3xl bg-zinc-800 flex items-center justify-center mb-6 border border-zinc-700">
                      {getFileIcon(previewItem.mimeType)}
                    </div>
                    <div className="text-xl font-medium mb-2 text-zinc-200">Preview not available</div>
                    <div className="text-zinc-500 text-xs max-w-xs mx-auto">This file format cannot be rendered in the browser. Save it to disk to open.</div>
                  </div>
                )}
              </div>
              <div className="px-6 py-4 bg-zinc-950 text-xs text-zinc-500 flex justify-between border-t border-zinc-800 font-mono">
                <div>SIZE: {formatBytes(previewItem.size)}</div>
                <div className="flex items-center gap-x-2 font-bold">
                  {previewItem.hashOk === true && <span className="text-emerald-400 flex items-center gap-x-1"><ShieldCheck className="w-3.5 h-3.5" /> AES-256 SECURE</span>}
                  {previewItem.hashOk === false && <span className="text-red-400 flex items-center gap-x-1"><ShieldAlert className="w-3.5 h-3.5" /> HASH CORRUPTED</span>}
                </div>
                <div>P2P</div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FOOTER */}
      {view === 'room' && (
        <div className="fixed bottom-0 left-0 right-0 h-12 border-t border-zinc-800 bg-zinc-950/90 backdrop-blur-xl z-30 flex items-center justify-between px-4 safe-bottom font-mono">
          <button onClick={handleLeave} className="sm:hidden flex items-center gap-x-2 px-3 py-1.5 text-xs font-medium rounded-2xl bg-zinc-900 border border-zinc-700">
            <X className="w-3.5 h-3.5" /> Leave
          </button>
          <div className="flex text-[10px] sm:text-xs text-zinc-500 gap-x-4 sm:gap-x-8 mx-auto sm:mx-0">
            <div className="hidden sm:block font-bold text-zinc-400">WebRTC DataChannel</div>
            <div className="hidden md:block">64KB Chunks • AES-256 E2EE</div>
            <div className="text-indigo-400 font-bold flex items-center gap-x-1"><Lock className="w-3 h-3 text-indigo-400" /> SECURE MODE</div>
          </div>
          <div className="w-16 sm:hidden"></div>
        </div>
      )}
    </div>
  );
}

// ---------- Sub components ----------

function OutgoingCard({
  transfer,
  onCancel,
  onPause,
  onResume,
}: {
  transfer: OutgoingTransfer;
  onCancel: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  const progress = transfer.file.size > 0 ? (transfer.bytesSent / transfer.file.size) * 100 : 0;
  const speed = transfer.bytesSent > 0 ? formatSpeed(transfer.bytesSent, transfer.startedAt) : '—';
  const remaining = transfer.file.size - transfer.bytesSent;
  const bytesPerSec = transfer.bytesSent / Math.max(0.001, (Date.now() - transfer.startedAt) / 1000);
  const eta = formatETA(remaining, bytesPerSec);

  return (
    <div className="bg-zinc-900 rounded-3xl p-5 border border-zinc-800 shadow-lg font-mono">
      <div className="flex items-start justify-between mb-4 gap-3">
        <div className="flex items-center gap-x-3 min-w-0 flex-1">
          {getFileIcon(transfer.file.type)}
          <div className="min-w-0 flex-1">
            <div className="font-semibold truncate text-sm flex items-center gap-x-2 font-sans text-white">
              {transfer.relPath || transfer.file.name}
              {transfer.hash && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />}
            </div>
            <div className="text-xs text-zinc-500 mt-1 flex items-center gap-x-3 flex-wrap">
              <span>{formatBytes(transfer.file.size)}</span>
              {transfer.status === 'hashing' && <span className="text-amber-400">Hashing…</span>}
              {transfer.status === 'sending' && <span className="text-indigo-400 font-bold font-mono">{speed}</span>}
              {transfer.status === 'paused' && <span className="text-amber-400">Paused</span>}
              {transfer.status === 'done' && <span className="text-emerald-400 font-bold">✓ Complete</span>}
              {transfer.status === 'cancelled' && <span className="text-red-400 font-bold">Cancelled</span>}
              {transfer.status === 'error' && <span className="text-red-400 font-bold">Error</span>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-x-2">
          {(transfer.status === 'sending' || transfer.status === 'paused') && (
            <button
              onClick={transfer.status === 'sending' ? onPause : onResume}
              className="px-3 py-1.5 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-300 transition-colors"
            >
              {transfer.status === 'sending' ? 'PAUSE' : 'RESUME'}
            </button>
          )}

          {(transfer.status === 'sending' || transfer.status === 'hashing' || transfer.status === 'paused') && (
            <button
              onClick={onCancel}
              className="px-3 py-1.5 rounded-2xl border border-red-500/30 text-red-400 hover:bg-red-500/20 text-xs font-semibold transition-colors flex-shrink-0"
            >
              CANCEL
            </button>
          )}
        </div>
      </div>

      <div className="h-2 bg-zinc-800 rounded-3xl overflow-hidden mb-2 shadow-inner">
        <motion.div
          className={cn(
            "h-full rounded-3xl",
            transfer.status === 'done'
              ? "bg-emerald-400"
              : transfer.status === 'error' || transfer.status === 'cancelled'
              ? "bg-red-400"
              : transfer.status === 'paused'
              ? "bg-amber-400"
              : transfer.status === 'hashing'
              ? "bg-indigo-400 animate-pulse"
              : "bg-gradient-to-r from-indigo-500 to-emerald-400"
          )}
          initial={{ width: 0 }}
          animate={{ width: transfer.status === 'hashing' ? '100%' : `${Math.min(100, progress)}%` }}
          transition={{ duration: 0.15 }}
        />
      </div>

      <div className="flex justify-between text-xs text-zinc-400 font-mono">
        <div className="font-bold">{progress.toFixed(0)}%</div>
        <div>{transfer.status === 'sending' ? `${formatBytes(remaining)} • ${eta}` : ''}</div>
      </div>
    </div>
  );
}

function IncomingCard({
  transfer,
  onDownload,
  onPreview,
}: {
  transfer: IncomingTransfer;
  onDownload: () => void;
  onPreview: () => void;
}) {
  const progress = transfer.size > 0 ? (transfer.bytesReceived / transfer.size) * 100 : 0;
  const isDone = transfer.status === 'done';
  const bytesPerSec = transfer.bytesReceived / Math.max(0.001, (Date.now() - transfer.startedAt) / 1000);
  const speed = formatSpeed(transfer.bytesReceived, transfer.startedAt);
  const remaining = transfer.size - transfer.bytesReceived;
  const eta = formatETA(remaining, bytesPerSec);

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="bg-zinc-900 rounded-3xl p-5 border border-zinc-800 shadow-lg font-mono">
      <div className="flex items-start gap-x-3 mb-4">
        {getFileIcon(transfer.mimeType)}
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate text-sm flex items-center gap-x-2 font-sans text-white">
            {transfer.name}
            {transfer.hashOk === true && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />}
            {transfer.hashOk === false && <ShieldAlert className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />}
            {transfer.isStreaming && <span className="text-[9px] px-2 py-0.5 bg-amber-500/10 text-amber-400 font-bold rounded-full border border-amber-500/20">DISK STREAM</span>}
            {transfer.isEncrypted && <span className="text-[9px] px-2 py-0.5 bg-indigo-500/10 text-indigo-400 font-bold rounded-full border border-indigo-500/20 flex items-center gap-x-0.5"><Lock className="w-2.5 h-2.5" /> AES</span>}
          </div>
          <div className="text-xs text-zinc-500 mt-1 flex items-center gap-x-3 flex-wrap">
            <span>{formatBytes(transfer.size)}</span>
            <span>from {transfer.fromDevice}</span>
            {transfer.status === 'receiving' && <span className="text-emerald-400 font-bold font-mono">{speed}</span>}
            {transfer.status === 'paused' && <span className="text-amber-400 font-bold">Paused</span>}
            {transfer.status === 'verifying' && <span className="text-indigo-400 font-bold animate-pulse">Verifying SHA-256…</span>}
          </div>
        </div>
        {transfer.status === 'cancelled' && <span className="text-xs text-red-400 font-bold">Cancelled</span>}
      </div>

      {(transfer.status === 'receiving' || transfer.status === 'verifying' || transfer.status === 'paused') && (
        <>
          <div className="h-2 bg-zinc-800 rounded-3xl overflow-hidden mb-2 shadow-inner">
            <motion.div
              className={cn(
                "h-full rounded-3xl",
                transfer.status === 'verifying'
                  ? "bg-indigo-400 animate-pulse"
                  : transfer.status === 'paused'
                  ? "bg-amber-400"
                  : "bg-gradient-to-r from-emerald-500 to-teal-400"
              )}
              animate={{ width: transfer.status === 'verifying' ? '100%' : `${progress}%` }}
              transition={{ duration: 0.15 }}
            />
          </div>
          <div className="flex justify-between text-xs text-zinc-500 font-mono">
            <div>{formatBytes(transfer.bytesReceived)} / {formatBytes(transfer.size)}</div>
            <div>{transfer.status === 'receiving' && bytesPerSec > 0 ? eta : ''}</div>
          </div>
        </>
      )}

      {isDone && (
        <div className="flex gap-x-3 mt-4">
          {!transfer.isStreaming && transfer.blob && (
            <button onClick={onPreview} className="flex-1 h-12 bg-zinc-800 hover:bg-zinc-700 font-sans font-semibold text-xs text-white rounded-2xl transition-colors shadow-sm">
              PREVIEW
            </button>
          )}
          <button onClick={onDownload} className={cn("h-12 bg-emerald-500 hover:bg-emerald-400 font-sans text-black font-bold text-xs rounded-2xl transition-colors flex items-center justify-center gap-x-2 shadow-lg shadow-emerald-500/20", transfer.isStreaming || !transfer.blob ? "flex-1" : "flex-1")}>
            <Download className="w-4 h-4" />
            {transfer.isStreaming ? 'SAVED TO DISK' : 'SAVE TO DISK'}
          </button>
        </div>
      )}
    </motion.div>
  );
}
