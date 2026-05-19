import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Video, Mic, MicOff, VideoOff, Maximize2, Minimize2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface Props {
  streamInfo: { stream: MediaStream; isRemote: boolean } | null;
  onEndCall: () => void;
}

export function MediaCallOverlay({ streamInfo, onEndCall }: Props) {
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (streamInfo && videoRef.current) {
      videoRef.current.srcObject = streamInfo.stream;
    }
  }, [streamInfo]);

  if (!streamInfo) return null;

  const toggleMute = () => {
    streamInfo.stream.getAudioTracks().forEach(t => { t.enabled = isMuted; });
    setIsMuted(!isMuted);
  };

  const toggleVideo = () => {
    streamInfo.stream.getVideoTracks().forEach(t => { t.enabled = isVideoOff; });
    setIsVideoOff(!isVideoOff);
  };

  const hasVideo = streamInfo.stream.getVideoTracks().length > 0;

  return (
    <AnimatePresence>
      <motion.div
        drag={!isExpanded}
        dragMomentum={false}
        initial={{ opacity: 0, scale: 0.8, y: 50, x: 50 }}
        animate={isExpanded ? { opacity: 1, scale: 1, x: 0, y: 0, width: '100%', height: '100%', top: 0, left: 0 } : { opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.8 }}
        className={`fixed z-50 overflow-hidden shadow-2xl transition-all duration-300 ${
          isExpanded
            ? 'inset-0 rounded-none bg-black flex flex-col items-center justify-center'
            : 'bottom-20 right-6 w-80 h-60 bg-zinc-900 border border-zinc-800 rounded-3xl cursor-move'
        }`}
      >
        <div className="absolute top-3 left-4 right-4 flex items-center justify-between z-10 pointer-events-auto bg-gradient-to-b from-black/60 to-transparent p-2 rounded-2xl">
          <div className="flex items-center gap-x-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
            <span className="text-xs font-medium text-white shadow-sm">
              {streamInfo.isRemote ? 'Remote Peer' : 'My Stream'}
            </span>
          </div>

          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="w-8 h-8 bg-black/40 hover:bg-black/60 rounded-xl flex items-center justify-center text-white"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>

        {hasVideo ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={!streamInfo.isRemote} // Mute local echo
            className="w-full h-full object-cover pointer-events-none bg-black"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-950 pointer-events-none">
            <div className="w-20 h-20 rounded-full bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center animate-pulse">
              <Phone className="w-8 h-8 text-indigo-400" />
            </div>
            <div className="text-sm font-medium mt-3 text-zinc-300">Voice Call in progress</div>
          </div>
        )}

        {/* Controls */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-x-3 bg-zinc-900/90 backdrop-blur-md px-4 py-2.5 rounded-3xl border border-zinc-800 pointer-events-auto shadow-lg">
          <button
            onClick={toggleMute}
            className={`w-10 h-10 rounded-2xl flex items-center justify-center transition-colors ${
              isMuted ? 'bg-red-500 text-white' : 'bg-zinc-800 text-white hover:bg-zinc-700'
            }`}
          >
            {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {hasVideo && (
            <button
              onClick={toggleVideo}
              className={`w-10 h-10 rounded-2xl flex items-center justify-center transition-colors ${
                isVideoOff ? 'bg-red-500 text-white' : 'bg-zinc-800 text-white hover:bg-zinc-700'
              }`}
            >
              {isVideoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
            </button>
          )}

          <button
            onClick={onEndCall}
            className="w-12 h-10 rounded-2xl bg-red-500 hover:bg-red-600 flex items-center justify-center text-white transition-colors"
          >
            <PhoneOff className="w-5 h-5" />
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
