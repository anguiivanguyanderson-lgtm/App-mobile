import { useEffect, useState } from 'react';
import { X, Activity, ArrowUpRight, ArrowDownLeft, Zap, HardDrive, Wifi } from 'lucide-react';
import { motion } from 'framer-motion';
import type { AnalyticsStats, RemotePeer } from '../hooks/usePeer';

interface Props {
  stats: AnalyticsStats;
  peers: RemotePeer[];
  speedLimitBps: number;
  onSetSpeedLimit: (bps: number) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i] + '/s';
}

function formatTotalBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function AnalyticsModal({ stats, peers, speedLimitBps, onSetSpeedLimit, onClose }: Props) {
  const [historyPoints, setHistoryPoints] = useState<{ up: number; down: number }[]>([]);
  const maxHistory = 20;

  useEffect(() => {
    setHistoryPoints(prev => [...prev, { up: stats.uploadSpeed, down: stats.downloadSpeed }].slice(-maxHistory));
  }, [stats.uploadSpeed, stats.downloadSpeed]);

  const maxValInHistory = Math.max(1024 * 1024, ...historyPoints.map(p => Math.max(p.up, p.down)));

  const pointsUp = historyPoints.map((p, idx) => {
    const x = (idx / (maxHistory - 1)) * 300;
    const y = 120 - (p.up / maxValInHistory) * 110;
    return `${x},${y}`;
  }).join(' ');

  const pointsDown = historyPoints.map((p, idx) => {
    const x = (idx / (maxHistory - 1)) * 300;
    const y = 120 - (p.down / maxValInHistory) * 110;
    return `${x},${y}`;
  }).join(' ');

  const limits = [
    { label: 'Unlimited', bps: 0 },
    { label: '25 MB/s', bps: 25 * 1024 * 1024 },
    { label: '10 MB/s', bps: 10 * 1024 * 1024 },
    { label: '5 MB/s', bps: 5 * 1024 * 1024 },
    { label: '1 MB/s', bps: 1024 * 1024 },
    { label: '500 KB/s', bps: 500 * 1024 },
  ];

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-zinc-900 border border-zinc-800 w-full max-w-2xl rounded-3xl overflow-hidden shadow-2xl"
      >
        <div className="px-6 py-5 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-x-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 flex items-center justify-center">
              <Activity className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="font-semibold text-lg">Speed & Analytics</div>
              <div className="text-xs text-zinc-500">Real-time WebRTC datachannel metrics</div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-2xl bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Real-time stats cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-zinc-950 p-4 rounded-2xl border border-zinc-800/80">
              <div className="flex items-center gap-x-1.5 text-xs text-zinc-400 mb-1">
                <ArrowUpRight className="w-4 h-4 text-indigo-400" /> Upload Speed
              </div>
              <div className="text-xl font-mono font-bold text-indigo-400">{formatBytes(stats.uploadSpeed)}</div>
              <div className="text-[10px] text-zinc-500 mt-1">{formatTotalBytes(stats.totalSentBytes)} total</div>
            </div>

            <div className="bg-zinc-950 p-4 rounded-2xl border border-zinc-800/80">
              <div className="flex items-center gap-x-1.5 text-xs text-zinc-400 mb-1">
                <ArrowDownLeft className="w-4 h-4 text-emerald-400" /> Download Speed
              </div>
              <div className="text-xl font-mono font-bold text-emerald-400">{formatBytes(stats.downloadSpeed)}</div>
              <div className="text-[10px] text-zinc-500 mt-1">{formatTotalBytes(stats.totalReceivedBytes)} total</div>
            </div>

            <div className="bg-zinc-950 p-4 rounded-2xl border border-zinc-800/80">
              <div className="flex items-center gap-x-1.5 text-xs text-zinc-400 mb-1">
                <Zap className="w-4 h-4 text-amber-400" /> Peak Speed
              </div>
              <div className="text-xl font-mono font-bold text-amber-400">{formatBytes(stats.peakSpeed)}</div>
              <div className="text-[10px] text-zinc-500 mt-1">Maximum in session</div>
            </div>

            <div className="bg-zinc-950 p-4 rounded-2xl border border-zinc-800/80">
              <div className="flex items-center gap-x-1.5 text-xs text-zinc-400 mb-1">
                <Wifi className="w-4 h-4 text-sky-400" /> Ping / Latency
              </div>
              <div className="text-xl font-mono font-bold text-sky-400">
                {peers.length > 0 ? `${peers[0].pingMs || '<1'} ms` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500 mt-1">P2P round-trip time</div>
            </div>
          </div>

          {/* SVG Speed Chart */}
          <div className="bg-zinc-950 p-5 rounded-3xl border border-zinc-800 relative">
            <div className="flex items-center justify-between mb-4">
              <div className="text-xs uppercase tracking-widest text-zinc-400">Bandwidth Monitor</div>
              <div className="flex items-center gap-x-4 text-[11px] font-mono">
                <span className="flex items-center gap-x-1"><span className="w-2 h-2 rounded-full bg-indigo-500"></span> Upload</span>
                <span className="flex items-center gap-x-1"><span className="w-2 h-2 rounded-full bg-emerald-400"></span> Download</span>
              </div>
            </div>

            <div className="h-32 w-full overflow-hidden relative">
              {/* Background grid */}
              <div className="absolute inset-0 grid grid-rows-4 border-y border-zinc-800/60 pointer-events-none">
                <div className="border-b border-zinc-800/40"></div>
                <div className="border-b border-zinc-800/40"></div>
                <div className="border-b border-zinc-800/40"></div>
                <div></div>
              </div>

              <svg viewBox="0 0 300 120" className="w-full h-full overflow-visible preserve-3d">
                {pointsUp.length > 0 && (
                  <path d={`M 0,120 L ${pointsUp} L 300,120`} fill="url(#gradUp)" opacity="0.15" />
                )}
                {pointsDown.length > 0 && (
                  <path d={`M 0,120 L ${pointsDown} L 300,120`} fill="url(#gradDown)" opacity="0.15" />
                )}
                {pointsUp.length > 0 && (
                  <polyline points={pointsUp} fill="none" stroke="#6366f1" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                )}
                {pointsDown.length > 0 && (
                  <polyline points={pointsDown} fill="none" stroke="#34d399" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                )}

                <defs>
                  <linearGradient id="gradUp" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="gradDown" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#34d399" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
            <div className="flex justify-between text-[10px] text-zinc-500 font-mono mt-2">
              <span>20s ago</span>
              <span>Live speed</span>
            </div>
          </div>

          {/* Speed / Bandwidth Limiter */}
          <div className="bg-zinc-950 p-5 rounded-3xl border border-zinc-800">
            <div className="flex items-center gap-x-2 text-sm font-medium mb-3">
              <HardDrive className="w-4 h-4 text-violet-400" /> Bandwidth Throttling (Speed Limit)
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {limits.map((lim) => (
                <button
                  key={lim.label}
                  onClick={() => onSetSpeedLimit(lim.bps)}
                  className={`px-3 py-2.5 rounded-2xl text-xs font-medium transition-all border ${
                    speedLimitBps === lim.bps
                      ? 'bg-indigo-500 text-white border-indigo-400 shadow-lg shadow-indigo-500/20'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-800'
                  }`}
                >
                  {lim.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
