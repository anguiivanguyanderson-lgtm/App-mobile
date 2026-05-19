import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  FileSharePeer,
  type RemotePeer,
  type OutgoingTransfer,
  type IncomingTransfer,
  type FileWithPath,
  peerIdToCode,
} from '../lib/webrtc';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface HistoryEntry {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  timestamp: number;
  isSent: boolean;
  peerName: string;
  blobAvailable: boolean;
  hashOk?: boolean;
}

export interface ChatMessage {
  id: string;
  text: string;
  from: string;
  fromDevice: string;
  ts: number;
  isMine: boolean;
}

export interface CallRequest {
  callType: 'audio' | 'video' | 'screen';
  fromDevice: string;
  peerId: string;
}

export interface RecentRoom {
  code: string;
  secretKey?: string;
  joinedAt: number;
  hostDevice?: string;
}

export interface AnalyticsStats {
  uploadSpeed: number;
  downloadSpeed: number;
  totalSentBytes: number;
  totalReceivedBytes: number;
  peakSpeed: number;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function usePeer() {
  const peerRef = useRef<FileSharePeer | null>(null);
  const historyRef = useRef<HistoryEntry[]>([]);

  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [roomCode, setRoomCode] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [myId, setMyId] = useState('');
  const [peers, setPeers] = useState<RemotePeer[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingTransfer[]>([]);
  const [incoming, setIncoming] = useState<IncomingTransfer[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [incomingCall, setIncomingCall] = useState<CallRequest | null>(null);
  const [callStream, setCallStream] = useState<{ stream: MediaStream; isRemote: boolean } | null>(null);

  // Analytics
  const [stats, setStats] = useState<AnalyticsStats>({
    uploadSpeed: 0,
    downloadSpeed: 0,
    totalSentBytes: 0,
    totalReceivedBytes: 0,
    peakSpeed: 0,
  });

  const lastSentBytesRef = useRef<{ ts: number; bytes: number }>({ ts: Date.now(), bytes: 0 });
  const lastReceivedBytesRef = useRef<{ ts: number; bytes: number }>({ ts: Date.now(), bytes: 0 });

  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(() => {
    try {
      const raw = localStorage.getItem('fs-v3-recent-rooms');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try {
      const raw = localStorage.getItem('fs-history');
      const parsed = raw ? JSON.parse(raw) : [];
      historyRef.current = parsed;
      return parsed;
    } catch {
      return [];
    }
  });

  const persistHistory = useCallback((entries: HistoryEntry[]) => {
    historyRef.current = entries;
    setHistory(entries);
    try {
      const capped = entries.slice(0, 200);
      localStorage.setItem('fs-history', JSON.stringify(capped));
    } catch {/* noop */}
  }, []);

  const addHistory = useCallback((entry: HistoryEntry) => {
    const next = [entry, ...historyRef.current.filter(h => h.id !== entry.id)];
    persistHistory(next);
  }, [persistHistory]);

  const addRecentRoom = useCallback((room: RecentRoom) => {
    setRecentRooms(prev => {
      const next = [room, ...prev.filter(r => r.code !== room.code)].slice(0, 8);
      try { localStorage.setItem('fs-v3-recent-rooms', JSON.stringify(next)); } catch {/* noop */}
      return next;
    });
  }, []);

  const cleanup = useCallback(() => {
    if (peerRef.current) {
      peerRef.current.disconnect();
      peerRef.current = null;
    }
    setPeers([]);
    setOutgoing([]);
    setIncoming([]);
    setChat([]);
    setIncomingCall(null);
    setCallStream(null);
    setMyId('');
    setRoomCode('');
    setStatus('idle');
  }, []);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  // -------- Analytics speed calculations --------
  useEffect(() => {
    if (status !== 'connected') return;
    const interval = setInterval(() => {
      const now = Date.now();
      // Outgoing speed
      let currentTotalSent = 0;
      outgoing.forEach(t => { currentTotalSent += t.bytesSent; });
      const sentDiff = Math.max(0, currentTotalSent - lastSentBytesRef.current.bytes);
      const sentTimeDiff = Math.max(0.001, (now - lastSentBytesRef.current.ts) / 1000);
      const curUploadSpeed = sentDiff / sentTimeDiff;

      // Incoming speed
      let currentTotalRecv = 0;
      incoming.forEach(t => { currentTotalRecv += t.bytesReceived; });
      const recvDiff = Math.max(0, currentTotalRecv - lastReceivedBytesRef.current.bytes);
      const recvTimeDiff = Math.max(0.001, (now - lastReceivedBytesRef.current.ts) / 1000);
      const curDownloadSpeed = recvDiff / recvTimeDiff;

      lastSentBytesRef.current = { ts: now, bytes: currentTotalSent };
      lastReceivedBytesRef.current = { ts: now, bytes: currentTotalRecv };

      setStats(prev => {
        const peak = Math.max(prev.peakSpeed, curUploadSpeed, curDownloadSpeed);
        return {
          uploadSpeed: curUploadSpeed,
          downloadSpeed: curDownloadSpeed,
          totalSentBytes: currentTotalSent,
          totalReceivedBytes: currentTotalRecv,
          peakSpeed: peak,
        };
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [status, outgoing, incoming]);

  const buildEvents = useCallback((onPeerJoinedExtra?: (p: RemotePeer) => void) => ({
    onOpen: (id: string) => {
      setMyId(id);
    },
    onError: (err: Error) => {
      console.error('Peer error:', err);
      const type = (err as any).type;
      if (type === 'peer-unavailable') {
        toast.error('Room not found or host offline');
        setStatus('idle');
      } else if (type === 'unavailable-id') {
        toast.error('This room ID is already taken');
        setStatus('idle');
      } else {
        toast.error(`Connection error: ${err.message || type || 'Unknown'}`);
        setStatus('error');
      }
    },
    onClose: () => {
      setStatus('idle');
    },
    onPeerJoined: (p: RemotePeer) => {
      setPeers(prev => [...prev.filter(x => x.connId !== p.connId), p]);
      toast.success(`${p.deviceName} connected`);
      onPeerJoinedExtra?.(p);
    },
    onPeerLeft: (peerId: string) => {
      setPeers(prev => prev.filter(p => p.peerId !== peerId));
      toast.info('A peer disconnected');
    },
    onPeerPing: (peerId: string, pingMs: number) => {
      setPeers(prev => prev.map(p => p.peerId === peerId ? { ...p, pingMs } : p));
    },
    onOutgoingUpdate: (t: OutgoingTransfer) => {
      setOutgoing(prev => {
        const idx = prev.findIndex(x => x.id === t.id);
        const next = [...prev];
        if (idx === -1) next.push({ ...t });
        else next[idx] = { ...t };
        return next;
      });
      if (t.status === 'done') {
        const peerNames = peerRef.current?.getPeers().map(p => p.deviceName).join(', ') || 'Peer';
        addHistory({
          id: t.id,
          name: t.relPath || t.file.name,
          size: t.file.size,
          mimeType: t.file.type,
          timestamp: Date.now(),
          isSent: true,
          peerName: peerNames,
          blobAvailable: false,
        });
      } else if (t.status === 'error') {
        toast.error(`Failed: ${t.file.name}`);
      }
    },
    onIncomingStart: (t: IncomingTransfer) => {
      setIncoming(prev => [{ ...t }, ...prev.filter(x => x.id !== t.id)]);
      toast(`📥 ${t.name}`, {
        description: `${formatBytes(t.size)} from ${t.fromDevice}${t.isEncrypted ? ' • 🔒 AES Encrypted' : ''}`,
      });
    },
    onIncomingUpdate: (t: IncomingTransfer) => {
      setIncoming(prev => prev.map(x => x.id === t.id ? { ...t } : x));
      if (t.status === 'done') {
        addHistory({
          id: t.id,
          name: t.relPath || t.name,
          size: t.size,
          mimeType: t.mimeType,
          timestamp: Date.now(),
          isSent: false,
          peerName: t.fromDevice,
          blobAvailable: !!t.blob,
          hashOk: t.hashOk,
        });
        if (t.hashOk === false) {
          toast.warning(`⚠️ Hash mismatch: ${t.name}`);
        } else if (t.isStreaming) {
          toast.success(`✓ Saved to disk: ${t.name}`);
        } else {
          toast.success(`✓ Received: ${t.name}`);
        }
      }
    },
    onChat: (msg: { text: string; from: string; fromDevice: string; ts: number }) => {
      const cm: ChatMessage = {
        id: 'm-' + msg.ts + Math.random().toString(36).slice(2, 6),
        text: msg.text,
        from: msg.from,
        fromDevice: msg.fromDevice,
        ts: msg.ts,
        isMine: false,
      };
      setChat(prev => [...prev, cm]);
    },
    onCallReq: (req: CallRequest) => {
      setIncomingCall(req);
    },
    onCallStart: (stream: MediaStream, isRemote: boolean) => {
      setCallStream({ stream, isRemote });
    },
    onCallEnd: () => {
      setCallStream(null);
      setIncomingCall(null);
      toast.info('Call ended');
    },
  }), [addHistory]);

  const createRoom = useCallback(async (customSecret?: string) => {
    cleanup();
    setStatus('connecting');
    const peer = new FileSharePeer(buildEvents());
    peerRef.current = peer;
    try {
      const code = await peer.createRoom(customSecret);
      setRoomCode(code);
      setSecretKey(customSecret || code);
      setStatus('connected');
      addRecentRoom({ code, secretKey: customSecret || code, joinedAt: Date.now(), hostDevice: 'My Room' });
      toast.success(`Room ${code} created`, {
        description: customSecret ? '🔒 Custom AES Key enabled' : '🔒 Secure AES-GCM Room',
      });
    } catch (err: any) {
      toast.error(`Failed to create room: ${err.message || err.type || 'Unknown'}`);
      setStatus('error');
    }
  }, [cleanup, buildEvents, addRecentRoom]);

  const joinRoom = useCallback(async (code: string, customSecret?: string) => {
    cleanup();
    const cleanCode = code.trim().toUpperCase().replace(/\s+/g, '');
    if (cleanCode.length < 4) {
      toast.error('Invalid room code');
      return;
    }
    setStatus('connecting');

    const peer = new FileSharePeer(buildEvents((p) => {
      setStatus('connected');
      setRoomCode(cleanCode);
      setSecretKey(customSecret || cleanCode);
      addRecentRoom({ code: cleanCode, secretKey: customSecret || cleanCode, joinedAt: Date.now(), hostDevice: p.deviceName });
    }));
    peerRef.current = peer;

    try {
      await peer.joinRoom(cleanCode, customSecret);
    } catch (err: any) {
      toast.error(`Failed to join: ${err.message || 'Unknown'}`);
      setStatus('idle');
    }
  }, [cleanup, buildEvents, addRecentRoom]);

  const setSpeedLimit = useCallback((maxBps: number) => {
    if (peerRef.current) {
      peerRef.current.maxSpeedLimitBps = maxBps;
      toast.success(`Speed limit set to ${maxBps === 0 ? 'Unlimited' : formatBytes(maxBps) + '/s'}`);
    }
  }, []);

  const sendFiles = useCallback(async (files: FileWithPath[] | File[]) => {
    const peer = peerRef.current;
    if (!peer || peer.getPeers().length === 0) {
      toast.error('No peer connected');
      return;
    }
    const normalized: FileWithPath[] = files.map(f =>
      'file' in f ? f as FileWithPath : { file: f as File }
    );
    peer.sendFiles(normalized);
  }, []);

  const sendChat = useCallback((text: string) => {
    const peer = peerRef.current;
    if (!peer || peer.getPeers().length === 0) {
      toast.error('No peer to chat with');
      return;
    }
    peer.sendChat(text);
    const cm: ChatMessage = {
      id: 'm-' + Date.now() + Math.random().toString(36).slice(2, 6),
      text,
      from: 'me',
      fromDevice: 'me',
      ts: Date.now(),
      isMine: true,
    };
    setChat(prev => [...prev, cm]);
  }, []);

  const startCall = useCallback(async (peerConnId: string, type: 'audio' | 'video' | 'screen') => {
    if (!peerRef.current) return;
    try {
      await peerRef.current.initiateCall(peerConnId, type);
      toast.success(`Initiating ${type} call...`);
    } catch (err: any) {
      toast.error(`Call failed: ${err.message}`);
    }
  }, []);

  const endCall = useCallback(() => {
    if (peerRef.current) peerRef.current.endCall();
    setCallStream(null);
    setIncomingCall(null);
  }, []);

  const cancelOutgoing = useCallback((id: string) => {
    const t = outgoing.find(x => x.id === id);
    if (t) t.cancelFn();
  }, [outgoing]);

  const pauseOutgoing = useCallback((id: string) => {
    const t = outgoing.find(x => x.id === id);
    if (t) t.pauseFn();
  }, [outgoing]);

  const resumeOutgoing = useCallback((id: string) => {
    const t = outgoing.find(x => x.id === id);
    if (t) t.resumeFn();
  }, [outgoing]);

  const downloadIncoming = useCallback((id: string) => {
    const t = incoming.find(x => x.id === id);
    if (!t) return;
    if (t.isStreaming) {
      toast.info('Already saved to disk during transfer');
      return;
    }
    if (!t.blob) {
      toast.error('File not ready');
      return;
    }
    const url = URL.createObjectURL(t.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = t.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`Saved: ${t.name}`);
  }, [incoming]);

  const clearHistory = useCallback(() => {
    persistHistory([]);
    toast.success('History cleared');
  }, [persistHistory]);

  const clearRecentRooms = useCallback(() => {
    setRecentRooms([]);
    try { localStorage.removeItem('fs-v3-recent-rooms'); } catch {/* noop */}
    toast.success('Recent rooms cleared');
  }, []);

  return {
    status,
    roomCode,
    secretKey,
    myId,
    peers,
    outgoing,
    incoming,
    chat,
    history,
    recentRooms,
    stats,
    incomingCall,
    callStream,
    createRoom,
    joinRoom,
    sendFiles,
    sendChat,
    setSpeedLimit,
    startCall,
    endCall,
    cancelOutgoing,
    pauseOutgoing,
    resumeOutgoing,
    downloadIncoming,
    clearHistory,
    clearRecentRooms,
    leave: cleanup,
  };
}

export { peerIdToCode };
export type { RemotePeer, OutgoingTransfer, IncomingTransfer };
