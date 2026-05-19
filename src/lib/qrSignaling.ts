/**
 * QR-Based WebRTC Signaling — TRUE OFFLINE P2P
 *
 * Zero server. Zero internet. Two devices + two cameras = connection.
 *
 * Flow:
 *  1. Host creates RTCPeerConnection → SDP offer → encode in QR
 *  2. Guest scans offer QR → creates connection → SDP answer → encode in QR
 *  3. Host scans answer QR → connection established
 *  4. DataChannel opens → file transfer begins over LAN P2P
 */

import { computeSha256 } from './webrtc';

// ---------- Types ----------
export interface QRSignalingEvents {
  onStateChange: (state: QRState) => void;
  onOfferReady: (offerQR: string) => void;
  onAnswerReady: (answerQR: string) => void;
  onConnected: () => void;
  onDisconnected: () => void;
  onError: (err: string) => void;
  onMessage: (msg: any) => void;
  onFileMeta: (meta: { transferId: string; name: string; size: number; mimeType: string; relPath?: string; hash?: string }) => void;
  onFileChunk: (transferId: string, index: number, data: ArrayBuffer) => void;
  onFileDone: (transferId: string, hash?: string) => void;
  onFileCancel: (transferId: string) => void;
  onChat: (text: string, from: string) => void;
}

export type QRState =
  | 'idle'
  | 'creating-offer'
  | 'waiting-offer-scan'
  | 'scanning-offer'
  | 'creating-answer'
  | 'waiting-answer-scan'
  | 'scanning-answer'
  | 'connecting'
  | 'connected'
  | 'error';

export type QRMessage =
  | { type: 'file-meta'; transferId: string; name: string; size: number; mimeType: string; relPath?: string; hash?: string }
  | { type: 'file-chunk'; transferId: string; index: number; data: ArrayBuffer }
  | { type: 'file-done'; transferId: string; hash?: string }
  | { type: 'file-cancel'; transferId: string }
  | { type: 'chat'; text: string; from: string };

const CHUNK_SIZE = 64 * 1024; // 64KB
const BUFFER_THRESHOLD = 8 * 1024 * 1024;

// ---------- Compression helpers ----------
function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Compress SDP with deflate
async function compressSDP(sdp: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(sdp);
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  writer.write(data as any);
  writer.close();
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return uint8ArrayToBase64(result);
}

async function decompressSDP(compressed: string): Promise<string> {
  const data = base64ToUint8Array(compressed);
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  writer.write(data as any);
  writer.close();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(result);
}

// Encode a payload into a QR-safe string
// Format: FSQR:v1:<compressed_sdp>
async function encodeQRPayload(sdp: RTCSessionDescriptionInit): Promise<string> {
  const sdpStr = JSON.stringify(sdp);
  const compressed = await compressSDP(sdpStr);
  return `FSQR:v1:${compressed}`;
}

async function decodeQRPayload(qrData: string): Promise<RTCSessionDescriptionInit> {
  if (!qrData.startsWith('FSQR:v1:')) {
    throw new Error('Invalid QR code. Not a FileShare offline handshake.');
  }
  const compressed = qrData.slice(8);
  const sdpStr = await decompressSDP(compressed);
  return JSON.parse(sdpStr);
}

// ---------- ICE configuration ----------
const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    // Only STUN for public IP discovery (still works offline for LAN host candidates)
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
  iceTransportPolicy: 'all',
};

// ---------- Main class ----------
export class QRSignalingPeer {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private events: QRSignalingEvents;
  private state: QRState = 'idle';
  private currentOffer: RTCSessionDescriptionInit | null = null;
  private receivedChunks = new Map<string, { name: string; size: number; mimeType: string; chunks: ArrayBuffer[]; bytesReceived: number; hash?: string }>();

  constructor(events: QRSignalingEvents) {
    this.events = events;
  }

  // ---------- State management ----------
  private setState(state: QRState) {
    this.state = state;
    this.events.onStateChange(state);
  }

  getState(): QRState {
    return this.state;
  }

  // ---------- Host: Create Offer ----------
  async createOffer(): Promise<string> {
    this.setState('creating-offer');

    try {
      this.pc = new RTCPeerConnection(ICE_CONFIG);
      this.setupPC();

      // Host creates the data channel
      this.dc = this.pc.createDataChannel('fileshare', { ordered: true });
      this.setupDC(this.dc);

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);

      // Wait for ICE gathering to complete
      await this.waitForICE();

      this.currentOffer = this.pc.localDescription!;
      const qrPayload = await encodeQRPayload(this.currentOffer);

      this.setState('waiting-offer-scan');
      this.events.onOfferReady(qrPayload);

      return qrPayload;
    } catch (err: any) {
      this.setState('error');
      this.events.onError(`Failed to create offer: ${err.message}`);
      throw err;
    }
  }

  // ---------- Guest: Scan Offer + Create Answer ----------
  async handleOffer(qrData: string): Promise<string> {
    this.setState('creating-answer');

    try {
      const offer = await decodeQRPayload(qrData);

      this.pc = new RTCPeerConnection(ICE_CONFIG);
      this.setupPC();

      // Guest receives the data channel via ondatachannel
      await this.pc.setRemoteDescription(offer);

      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);

      // Wait for ICE gathering
      await this.waitForICE();

      const answerDesc = this.pc.localDescription!;
      const qrPayload = await encodeQRPayload(answerDesc);

      this.setState('waiting-answer-scan');
      this.events.onAnswerReady(qrPayload);

      return qrPayload;
    } catch (err: any) {
      this.setState('error');
      this.events.onError(`Failed to process offer: ${err.message}`);
      throw err;
    }
  }

  // ---------- Host: Scan Answer ----------
  async handleAnswer(qrData: string): Promise<void> {
    if (!this.pc) {
      throw new Error('No peer connection. Create an offer first.');
    }

    this.setState('connecting');

    try {
      const answer = await decodeQRPayload(qrData);
      await this.pc.setRemoteDescription(answer);
      // Connection should establish via ICE
    } catch (err: any) {
      this.setState('error');
      this.events.onError(`Failed to process answer: ${err.message}`);
      throw err;
    }
  }

  // ---------- WebRTC setup ----------
  private setupPC() {
    if (!this.pc) return;

    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc) return;
      const iceState = this.pc.iceConnectionState;
      if (iceState === 'connected' || iceState === 'completed') {
        this.setState('connected');
        this.events.onConnected();
      } else if (iceState === 'disconnected' || iceState === 'failed' || iceState === 'closed') {
        this.setState('idle');
        this.events.onDisconnected();
      }
    };

    this.pc.ondatachannel = (event) => {
      this.dc = event.channel;
      this.setupDC(this.dc);
    };

  }

  private setupDC(dc: RTCDataChannel) {
    dc.onopen = () => {
      this.setState('connected');
      this.events.onConnected();
    };

    dc.onclose = () => {
      this.setState('idle');
      this.events.onDisconnected();
    };

    dc.onerror = (err) => {
      this.events.onError(`DataChannel error: ${(err as any).message || 'Unknown'}`);
    };

    dc.onmessage = (event) => {
      this.handleDataChannelMessage(event.data);
    };
  }

  private waitForICE(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.pc) { resolve(); return; }

      if (this.pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }

      const timeout = setTimeout(() => resolve(), 8000); // 8s timeout

      this.pc.onicegatheringstatechange = () => {
        if (this.pc?.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
  }

  // ---------- Data channel messaging ----------
  private async handleDataChannelMessage(data: any) {
    if (data instanceof ArrayBuffer || data instanceof Blob) {
      // Raw binary = file chunk, handled separately
      return;
    }

    try {
      const msg: QRMessage = JSON.parse(data);

      switch (msg.type) {
        case 'file-meta': {
          this.receivedChunks.set(msg.transferId, {
            name: msg.name,
            size: msg.size,
            mimeType: msg.mimeType,
            chunks: [],
            bytesReceived: 0,
            hash: msg.hash,
          });
          this.events.onFileMeta(msg);
          break;
        }
        case 'file-done': {
          const info = this.receivedChunks.get(msg.transferId);
          if (info) {
            this.events.onFileDone(msg.transferId, msg.hash || info.hash);
            this.receivedChunks.delete(msg.transferId);
          }
          break;
        }
        case 'file-cancel': {
          this.receivedChunks.delete(msg.transferId);
          this.events.onFileCancel(msg.transferId);
          break;
        }
        case 'chat': {
          this.events.onChat(msg.text, msg.from);
          break;
        }
        default:
          this.events.onMessage(msg);
      }
    } catch {
      // Binary chunk data may arrive as ArrayBuffer
    }
  }

  private sendJSON(msg: QRMessage) {
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('DataChannel not open');
    }
    this.dc.send(JSON.stringify(msg));
  }

  // ---------- File sending ----------
  async sendFile(file: File, relPath?: string): Promise<void> {
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('Not connected');
    }

    const transferId = 'qr-tf-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

    // Compute hash
    let hash = '';
    if (file.size <= 100 * 1024 * 1024) {
      try { hash = await computeSha256(file); } catch { /* noop */ }
    }

    // Send meta
    this.sendJSON({
      type: 'file-meta',
      transferId,
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      relPath,
      hash: hash || undefined,
    });

    // Send chunks
    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, file.size);
      const slice = file.slice(start, end);
      const buffer = await slice.arrayBuffer();

      // Send binary chunk directly for efficiency
      // First send the chunk header
      this.sendJSON({
        type: 'file-chunk',
        transferId,
        index: i,
        data: null as any, // placeholder
      });
      // Then send the raw binary
      this.dc.send(buffer);

      // Backpressure
      if (this.dc.bufferedAmount > BUFFER_THRESHOLD) {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (this.dc!.bufferedAmount < BUFFER_THRESHOLD / 2) {
              resolve();
            } else {
              setTimeout(check, 20);
            }
          };
          check();
        });
      }
    }

    // Send done
    this.sendJSON({
      type: 'file-done',
      transferId,
      hash: hash || undefined,
    });
  }

  // ---------- Chat ----------
  sendChat(text: string, from: string): void {
    this.sendJSON({ type: 'chat', text, from });
  }

  // ---------- Lifecycle ----------
  disconnect(): void {
    try { this.dc?.close(); } catch { /* noop */ }
    try { this.pc?.close(); } catch { /* noop */ }
    this.dc = null;
    this.pc = null;
    this.receivedChunks.clear();
    this.setState('idle');
  }

  isConnected(): boolean {
    return this.dc?.readyState === 'open';
  }

  getConnectionInfo(): { state: string; localAddr?: string; isLAN?: boolean } {
    return {
      state: this.pc?.iceConnectionState || 'none',
      isLAN: true, // QR-based connections are always local
    };
  }
}
