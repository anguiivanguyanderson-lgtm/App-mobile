import Peer, { DataConnection, MediaConnection } from 'peerjs';
import streamSaver from 'streamsaver';

const CHUNK_SIZE = 64 * 1024; // 64KB
const BUFFER_THRESHOLD = 8 * 1024 * 1024; // 8MB
const STREAM_THRESHOLD = 50 * 1024 * 1024; // 50MB → use StreamSaver

// ---------- Cryptography (AES-GCM) ----------
export async function deriveKey(secret: string, salt: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptChunk(key: CryptoKey, data: ArrayBuffer): Promise<{ cipher: ArrayBuffer; iv: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv.buffer as ArrayBuffer) },
    key,
    data
  );
  return { cipher, iv };
}

export async function decryptChunk(key: CryptoKey, cipher: ArrayBuffer, iv: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv.buffer as ArrayBuffer) },
    key,
    cipher
  );
}

// ---------- Message types ----------
export type FSMessage =
  | { type: 'hello'; deviceId: string; deviceName: string }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'file-meta'; transferId: string; name: string; size: number; mimeType: string; from: string; relPath?: string; hash?: string; isEncrypted?: boolean }
  | { type: 'file-chunk'; transferId: string; index: number; data: ArrayBuffer; iv?: Uint8Array }
  | { type: 'file-done'; transferId: string; hash?: string }
  | { type: 'file-cancel'; transferId: string }
  | { type: 'file-pause'; transferId: string }
  | { type: 'file-resume'; transferId: string }
  | { type: 'file-ack'; transferId: string; ok: boolean }
  | { type: 'chat'; text: string; from: string }
  | { type: 'call-req'; callType: 'audio' | 'video' | 'screen'; from: string; peerId: string }
  | { type: 'call-resp'; accepted: boolean; from: string };

// ---------- Public types ----------
export interface RemotePeer {
  connId: string;
  peerId: string;
  deviceName: string;
  deviceId: string;
  pingMs?: number;
}

export interface FileWithPath {
  file: File;
  relPath?: string;
}

export interface OutgoingTransfer {
  id: string;
  file: File;
  relPath?: string;
  bytesSent: number;
  status: 'pending' | 'hashing' | 'sending' | 'paused' | 'done' | 'cancelled' | 'error';
  error?: string;
  hash?: string;
  startedAt: number;
  isPaused: boolean;
  cancelFn: () => void;
  pauseFn: () => void;
  resumeFn: () => void;
}

export interface IncomingTransfer {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  fromPeerId: string;
  fromDevice: string;
  bytesReceived: number;
  chunks: ArrayBuffer[];
  status: 'receiving' | 'paused' | 'verifying' | 'done' | 'cancelled' | 'error';
  blob?: Blob;
  startedAt: number;
  expectedHash?: string;
  computedHash?: string;
  hashOk?: boolean;
  streamWriter?: WritableStreamDefaultWriter<Uint8Array>;
  isStreaming?: boolean;
  relPath?: string;
  isEncrypted?: boolean;
}

export interface FileShareEvents {
  onOpen: (myId: string) => void;
  onError: (err: Error) => void;
  onClose: () => void;
  onPeerJoined: (peer: RemotePeer) => void;
  onPeerLeft: (peerId: string) => void;
  onPeerPing: (peerId: string, pingMs: number) => void;
  onOutgoingUpdate: (transfer: OutgoingTransfer) => void;
  onIncomingStart: (transfer: IncomingTransfer) => void;
  onIncomingUpdate: (transfer: IncomingTransfer) => void;
  onChat?: (msg: { text: string; from: string; fromDevice: string; ts: number }) => void;
  onCallReq?: (req: { callType: 'audio' | 'video' | 'screen'; fromDevice: string; peerId: string }) => void;
  onCallStart?: (stream: MediaStream, isRemote: boolean) => void;
  onCallEnd?: () => void;
}

// ---------- Utils ----------
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return code;
}

function codeToPeerId(code: string): string {
  return `fileshare-v3-${code.toLowerCase()}`;
}

export function peerIdToCode(peerId: string): string {
  return peerId.replace(/^fileshare-v3-/, '').toUpperCase();
}

function getDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android Phone' : 'Android Tablet';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'Web Browser';
}

function randomDeviceId(): string {
  const stored = localStorage.getItem('fs-device-id');
  if (stored) return stored;
  const id = 'dev-' + Math.random().toString(36).slice(2, 10);
  localStorage.setItem('fs-device-id', id);
  return id;
}

export async function computeSha256(blob: Blob | ArrayBuffer): Promise<string> {
  const buffer = blob instanceof Blob ? await blob.arrayBuffer() : blob;
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Main class ----------
export class FileSharePeer {
  private peer: Peer | null = null;
  private connections = new Map<string, DataConnection>();
  private peerById = new Map<string, RemotePeer>();
  private outgoing = new Map<string, OutgoingTransfer>();
  private incoming = new Map<string, IncomingTransfer>();
  private activeCalls = new Map<string, MediaConnection>();
  public currentStream: MediaStream | null = null;
  public remoteStream: MediaStream | null = null;

  private events: FileShareEvents;
  private myDeviceId: string;
  private myDeviceName: string;
  public roomCode = '';
  public isHost = false;
  private aesKey: CryptoKey | null = null;
  private secretKeyStr = '';

  private pingInterval: NodeJS.Timeout | null = null;
  public maxSpeedLimitBps = 0; // 0 = unlimited

  constructor(events: FileShareEvents) {
    this.events = events;
    this.myDeviceId = randomDeviceId();
    this.myDeviceName = getDeviceName();
  }

  // ---------- Lifecycle ----------
  async createRoom(secretKey?: string): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const code = generateRoomCode();
      const peerId = codeToPeerId(code);
      try {
        await this.initPeer(peerId);
        this.roomCode = code;
        this.isHost = true;
        this.secretKeyStr = secretKey || code;
        this.aesKey = await deriveKey(this.secretKeyStr, 'fs-v3-secure-salt');
        this.startPinging();
        return code;
      } catch (err: any) {
        if (i === 4) throw err;
      }
    }
    throw new Error('Could not create room');
  }

  async joinRoom(code: string, secretKey?: string): Promise<void> {
    const peerId = codeToPeerId(code);
    await this.initPeer();
    this.roomCode = code.toUpperCase();
    this.isHost = false;
    this.secretKeyStr = secretKey || code;
    this.aesKey = await deriveKey(this.secretKeyStr, 'fs-v3-secure-salt');

    const conn = this.peer!.connect(peerId, { reliable: true });
    this.setupConnection(conn);
    this.startPinging();
  }

  private initPeer(id?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id) : new Peer();
      let resolved = false;

      peer.on('open', (pid) => {
        if (resolved) return;
        resolved = true;
        this.peer = peer;
        this.events.onOpen(pid);
        resolve();
      });

      peer.on('error', (err) => {
        if (!resolved) {
          resolved = true;
          reject(err);
        } else {
          this.events.onError(err);
        }
      });

      peer.on('connection', (conn) => {
        this.setupConnection(conn);
      });

      peer.on('call', (call) => {
        this.handleIncomingCall(call);
      });

      peer.on('close', () => {
        this.events.onClose();
      });

      peer.on('disconnected', () => {
        try { peer.reconnect(); } catch {/* noop */}
      });
    });
  }

  disconnect(): void {
    if (this.pingInterval) clearInterval(this.pingInterval);
    this.endCall();

    this.outgoing.forEach(t => {
      try { t.cancelFn(); } catch {/* noop */}
    });
    this.incoming.forEach(t => {
      if (t.streamWriter) {
        try { t.streamWriter.abort(); } catch {/* noop */}
      }
    });
    this.connections.forEach(c => {
      try { c.close(); } catch {/* noop */}
    });
    this.connections.clear();
    this.peerById.clear();
    this.outgoing.clear();
    this.incoming.clear();
    try { this.peer?.destroy(); } catch {/* noop */}
    this.peer = null;
  }

  // ---------- Ping / Latency ----------
  private startPinging(): void {
    if (this.pingInterval) clearInterval(this.pingInterval);
    this.pingInterval = setInterval(() => {
      this.connections.forEach(c => {
        c.send({ type: 'ping', ts: Date.now() });
      });
    }, 3000);
  }

  // ---------- Chat ----------
  sendChat(text: string): void {
    const msg: FSMessage = { type: 'chat', text, from: this.myDeviceName };
    this.connections.forEach(c => c.send(msg));
  }

  // ---------- Media / Calls ----------
  async initiateCall(peerConnId: string, callType: 'audio' | 'video' | 'screen'): Promise<void> {
    const targetPeer = this.peerById.get(peerConnId);
    if (!targetPeer || !this.peer) throw new Error('Target peer offline');

    try {
      let stream: MediaStream;
      if (callType === 'screen') {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          video: callType === 'video',
          audio: true,
        });
      }

      this.currentStream = stream;
      this.events.onCallStart?.(stream, false);

      const call = this.peer.call(targetPeer.peerId, stream);
      this.activeCalls.set(targetPeer.connId, call);

      call.on('stream', (remoteStream) => {
        this.remoteStream = remoteStream;
        this.events.onCallStart?.(remoteStream, true);
      });

      call.on('close', () => {
        this.endCall();
      });

      // Notify peer via datachannel as well
      const conn = this.connections.get(peerConnId);
      if (conn) {
        conn.send({ type: 'call-req', callType, from: this.myDeviceName, peerId: this.peer.id });
      }

    } catch (err) {
      this.endCall();
      throw err;
    }
  }

  private handleIncomingCall(call: MediaConnection): void {
    // Auto accept or trigger UI prompt
    this.activeCalls.set(call.peer, call);

    // Answer with audio/video if possible, or just receive
    navigator.mediaDevices.getUserMedia({ audio: true, video: true })
      .then((stream) => {
        this.currentStream = stream;
        this.events.onCallStart?.(stream, false);
        call.answer(stream);
      })
      .catch(() => {
        // Answer without sending stream
        call.answer();
      });

    call.on('stream', (remoteStream) => {
      this.remoteStream = remoteStream;
      this.events.onCallStart?.(remoteStream, true);
    });

    call.on('close', () => {
      this.endCall();
    });
  }

  endCall(): void {
    this.activeCalls.forEach(c => {
      try { c.close(); } catch {/* noop */}
    });
    this.activeCalls.clear();

    if (this.currentStream) {
      this.currentStream.getTracks().forEach(t => t.stop());
      this.currentStream = null;
    }
    this.remoteStream = null;
    this.events.onCallEnd?.();
  }

  // ---------- Connection handling ----------
  private setupConnection(conn: DataConnection): void {
    conn.on('open', () => {
      this.connections.set(conn.connectionId, conn);
      const hello: FSMessage = {
        type: 'hello',
        deviceId: this.myDeviceId,
        deviceName: this.myDeviceName,
      };
      conn.send(hello);
    });

    conn.on('data', (data) => {
      this.handleMessage(conn, data as FSMessage);
    });

    conn.on('close', () => {
      this.removeConnection(conn.connectionId);
    });

    conn.on('error', () => {
      this.removeConnection(conn.connectionId);
    });
  }

  private removeConnection(connId: string): void {
    const peer = this.peerById.get(connId);
    this.connections.delete(connId);
    this.peerById.delete(connId);
    if (peer) {
      this.events.onPeerLeft(peer.peerId);
    }
    this.incoming.forEach((t, id) => {
      if (t.fromPeerId === connId && t.status === 'receiving') {
        t.status = 'cancelled';
        if (t.streamWriter) {
          try { t.streamWriter.abort(); } catch {/* noop */}
        }
        this.events.onIncomingUpdate(t);
        this.incoming.delete(id);
      }
    });
  }

  private async handleMessage(conn: DataConnection, msg: FSMessage): Promise<void> {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'hello': {
        const peer: RemotePeer = {
          connId: conn.connectionId,
          peerId: conn.peer,
          deviceId: msg.deviceId,
          deviceName: msg.deviceName,
          pingMs: 0,
        };
        this.peerById.set(conn.connectionId, peer);
        this.events.onPeerJoined(peer);
        break;
      }

      case 'ping': {
        conn.send({ type: 'pong', ts: msg.ts });
        break;
      }

      case 'pong': {
        const rtt = Date.now() - msg.ts;
        const ping = Math.max(1, Math.floor(rtt / 2));
        const peer = this.peerById.get(conn.connectionId);
        if (peer) {
          peer.pingMs = ping;
          this.events.onPeerPing(peer.peerId, ping);
        }
        break;
      }

      case 'file-meta': {
        const useStreaming = msg.size > STREAM_THRESHOLD;
        const transfer: IncomingTransfer = {
          id: msg.transferId,
          name: msg.name,
          size: msg.size,
          mimeType: msg.mimeType,
          fromPeerId: conn.connectionId,
          fromDevice: this.peerById.get(conn.connectionId)?.deviceName ?? 'Unknown',
          bytesReceived: 0,
          chunks: [],
          status: 'receiving',
          startedAt: Date.now(),
          expectedHash: msg.hash,
          relPath: msg.relPath,
          isStreaming: useStreaming,
          isEncrypted: msg.isEncrypted,
        };

        if (useStreaming) {
          try {
            const fileStream = streamSaver.createWriteStream(msg.name, {
              size: msg.size,
            });
            transfer.streamWriter = fileStream.getWriter();
          } catch {
            transfer.isStreaming = false;
          }
        }

        this.incoming.set(msg.transferId, transfer);
        this.events.onIncomingStart(transfer);
        break;
      }

      case 'file-chunk': {
        const t = this.incoming.get(msg.transferId);
        if (!t || t.status === 'paused') return;

        let bufferData: ArrayBuffer = msg.data;

        // Decrypt if encrypted
        if (t.isEncrypted && this.aesKey && msg.iv) {
          try {
            bufferData = await decryptChunk(this.aesKey, msg.data, msg.iv);
          } catch (err) {
            t.status = 'error';
            this.events.onIncomingUpdate(t);
            return;
          }
        }

        if (t.isStreaming && t.streamWriter) {
          try {
            await t.streamWriter.write(new Uint8Array(bufferData));
            t.bytesReceived += bufferData.byteLength;
          } catch {
            t.status = 'error';
            this.events.onIncomingUpdate(t);
            return;
          }
        } else {
          t.chunks[msg.index] = bufferData;
          t.bytesReceived += bufferData.byteLength;
        }
        this.events.onIncomingUpdate(t);
        break;
      }

      case 'file-pause': {
        const t = this.incoming.get(msg.transferId);
        if (t && t.status === 'receiving') {
          t.status = 'paused';
          this.events.onIncomingUpdate(t);
        }
        break;
      }

      case 'file-resume': {
        const t = this.incoming.get(msg.transferId);
        if (t && t.status === 'paused') {
          t.status = 'receiving';
          this.events.onIncomingUpdate(t);
        }
        break;
      }

      case 'file-done': {
        const t = this.incoming.get(msg.transferId);
        if (!t) return;

        if (t.isStreaming && t.streamWriter) {
          try { await t.streamWriter.close(); } catch {/* noop */}
          t.status = 'done';
          this.events.onIncomingUpdate(t);
        } else {
          t.status = 'verifying';
          this.events.onIncomingUpdate(t);

          const blob = new Blob(t.chunks.filter(Boolean), {
            type: t.mimeType || 'application/octet-stream',
          });
          t.blob = blob;

          if (msg.hash || t.expectedHash) {
            try {
              const computed = await computeSha256(blob);
              t.computedHash = computed;
              t.hashOk = computed === (msg.hash || t.expectedHash);
            } catch {
              t.hashOk = undefined;
            }
          }

          t.status = 'done';
          t.chunks = [];
          this.events.onIncomingUpdate(t);
        }
        break;
      }

      case 'file-cancel': {
        const t = this.incoming.get(msg.transferId);
        if (!t) return;
        t.status = 'cancelled';
        if (t.streamWriter) {
          try { t.streamWriter.abort(); } catch {/* noop */}
        }
        this.events.onIncomingUpdate(t);
        this.incoming.delete(msg.transferId);
        break;
      }

      case 'chat': {
        this.events.onChat?.({
          text: msg.text,
          from: msg.from,
          fromDevice: this.peerById.get(conn.connectionId)?.deviceName ?? msg.from,
          ts: Date.now(),
        });
        break;
      }

      case 'call-req': {
        this.events.onCallReq?.({
          callType: msg.callType,
          fromDevice: this.peerById.get(conn.connectionId)?.deviceName ?? msg.from,
          peerId: msg.peerId,
        });
        break;
      }
    }
  }

  // ---------- Sending ----------
  async sendFile(file: File, relPath?: string): Promise<void> {
    if (this.connections.size === 0) {
      throw new Error('No peers connected');
    }

    const transferId = 'tf-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

    let cancelled = false;
    let bytesSent = 0;

    const transfer: OutgoingTransfer = {
      id: transferId,
      file,
      relPath,
      bytesSent: 0,
      status: 'hashing',
      startedAt: Date.now(),
      isPaused: false,
      cancelFn: () => {
        cancelled = true;
        transfer.status = 'cancelled';
        const cancel: FSMessage = { type: 'file-cancel', transferId };
        this.connections.forEach(c => c.send(cancel));
        this.events.onOutgoingUpdate(transfer);
      },
      pauseFn: () => {
        if (transfer.status === 'sending') {
          transfer.isPaused = true;
          transfer.status = 'paused';
          const pause: FSMessage = { type: 'file-pause', transferId };
          this.connections.forEach(c => c.send(pause));
          this.events.onOutgoingUpdate(transfer);
        }
      },
      resumeFn: () => {
        if (transfer.status === 'paused') {
          transfer.isPaused = false;
          transfer.status = 'sending';
          const resume: FSMessage = { type: 'file-resume', transferId };
          this.connections.forEach(c => c.send(resume));
          this.events.onOutgoingUpdate(transfer);
        }
      },
    };
    this.outgoing.set(transferId, transfer);
    this.events.onOutgoingUpdate(transfer);

    try {
      let hash = '';
      if (file.size <= 100 * 1024 * 1024) {
        try { hash = await computeSha256(file); transfer.hash = hash; } catch {/* noop */}
      }

      if (cancelled) return;

      transfer.status = 'sending';
      transfer.startedAt = Date.now();
      this.events.onOutgoingUpdate(transfer);

      const isEncrypted = !!this.aesKey;
      const meta: FSMessage = {
        type: 'file-meta',
        transferId,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        from: this.myDeviceName,
        relPath,
        hash: hash || undefined,
        isEncrypted,
      };
      this.connections.forEach(c => c.send(meta));

      for (let i = 0; i < totalChunks; i++) {
        if (cancelled) return;

        // Pause loop
        while (transfer.isPaused && !cancelled) {
          await new Promise(r => setTimeout(r, 100));
        }
        if (cancelled) return;

        const chunkStartTime = Date.now();
        const start = i * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const slice = file.slice(start, end);
        const buffer = await slice.arrayBuffer();

        let dataToSend: ArrayBuffer = buffer;
        let ivToSend: Uint8Array | undefined;

        if (isEncrypted && this.aesKey) {
          const encResult = await encryptChunk(this.aesKey, buffer);
          dataToSend = encResult.cipher;
          ivToSend = encResult.iv;
        }

        const peers = Array.from(this.connections.values());
        for (const conn of peers) {
          const msg: FSMessage = {
            type: 'file-chunk',
            transferId,
            index: i,
            data: dataToSend,
            iv: ivToSend,
          };
          conn.send(msg);

          const dc = (conn as any).dataChannel as RTCDataChannel | undefined;
          if (dc && dc.bufferedAmount > BUFFER_THRESHOLD) {
            await this.waitForBufferDrain(dc);
          }
        }

        bytesSent += buffer.byteLength;
        transfer.bytesSent = bytesSent;
        this.events.onOutgoingUpdate(transfer);

        // Speed limiting
        if (this.maxSpeedLimitBps > 0) {
          const chunkDuration = Date.now() - chunkStartTime;
          const expectedDuration = (buffer.byteLength / this.maxSpeedLimitBps) * 1000;
          if (chunkDuration < expectedDuration) {
            await new Promise(r => setTimeout(r, expectedDuration - chunkDuration));
          }
        }
      }

      if (!cancelled) {
        const done: FSMessage = { type: 'file-done', transferId, hash: hash || undefined };
        this.connections.forEach(c => c.send(done));
        transfer.status = 'done';
        this.events.onOutgoingUpdate(transfer);
      }
    } catch (err: any) {
      transfer.status = 'error';
      transfer.error = err.message || 'Transfer failed';
      this.events.onOutgoingUpdate(transfer);
    }
  }

  async sendFiles(files: FileWithPath[]): Promise<void> {
    for (const f of files) {
      try { await this.sendFile(f.file, f.relPath); } catch {/* noop */}
    }
  }

  private waitForBufferDrain(dc: RTCDataChannel): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (dc.bufferedAmount < BUFFER_THRESHOLD / 2) {
          resolve();
        } else {
          setTimeout(check, 20);
        }
      };
      check();
    });
  }

  getPeers(): RemotePeer[] {
    return Array.from(this.peerById.values());
  }

  isConnected(): boolean {
    return this.peer !== null && !this.peer.destroyed;
  }
}

// ---------- Folder reading via Drag&Drop ----------
export async function readDataTransferItems(items: DataTransferItemList): Promise<FileWithPath[]> {
  const files: FileWithPath[] = [];
  const promises: Promise<void>[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== 'file') continue;
    const entry = (item as any).webkitGetAsEntry?.();
    if (entry) {
      promises.push(traverseEntry(entry, '', files));
    } else {
      const f = item.getAsFile();
      if (f) files.push({ file: f });
    }
  }

  await Promise.all(promises);
  return files;
}

function traverseEntry(entry: any, path: string, out: FileWithPath[]): Promise<void> {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((file: File) => {
        out.push({ file, relPath: path ? `${path}/${file.name}` : undefined });
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const newPath = path ? `${path}/${entry.name}` : entry.name;
      const allEntries: any[] = [];

      const readEntries = () => {
        reader.readEntries(async (entries: any[]) => {
          if (entries.length === 0) {
            const sub = allEntries.map(e => traverseEntry(e, newPath, out));
            await Promise.all(sub);
            resolve();
          } else {
            allEntries.push(...entries);
            readEntries();
          }
        }, () => resolve());
      };
      readEntries();
    } else {
      resolve();
    }
  });
}
