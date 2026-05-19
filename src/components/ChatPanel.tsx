import { useEffect, useRef, useState } from 'react';
import { Send, MessageCircle } from 'lucide-react';
import { cn } from '../utils/cn';
import type { ChatMessage } from '../hooks/usePeer';

interface Props {
  messages: ChatMessage[];
  onSend: (text: string) => void;
  disabled?: boolean;
}

export function ChatPanel({ messages, onSend, disabled }: Props) {
  const [text, setText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const handleSend = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText('');
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-3xl flex flex-col h-[480px]">
      <div className="px-5 py-4 border-b border-zinc-800 flex items-center gap-x-3">
        <MessageCircle className="w-5 h-5 text-violet-400" />
        <div>
          <div className="font-semibold">Chat with peer</div>
          <div className="text-xs text-zinc-500">Messages sent via WebRTC</div>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 p-4 overflow-y-auto space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-sm">
            No messages yet. Say hi 👋
          </div>
        ) : (
          messages.map(m => (
            <div
              key={m.id}
              className={cn(
                'flex',
                m.isMine ? 'justify-end' : 'justify-start'
              )}
            >
              <div className={cn(
                'max-w-[80%] px-4 py-2.5 rounded-3xl text-sm break-words',
                m.isMine
                  ? 'bg-indigo-500 text-white rounded-br-md'
                  : 'bg-zinc-800 text-white rounded-bl-md'
              )}>
                {!m.isMine && (
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400 mb-1">
                    {m.fromDevice}
                  </div>
                )}
                <div>{m.text}</div>
                <div className={cn(
                  'text-[9px] mt-1 opacity-60',
                  m.isMine ? 'text-right' : 'text-left'
                )}>
                  {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="p-3 border-t border-zinc-800 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
          placeholder="Type a message..."
          disabled={disabled}
          className="flex-1 bg-zinc-950 border border-zinc-700 rounded-2xl px-4 py-2.5 text-sm focus:border-indigo-400 focus:outline-none disabled:opacity-50"
        />
        <button
          onClick={handleSend}
          disabled={disabled || !text.trim()}
          className="px-4 bg-indigo-500 hover:bg-indigo-400 text-white rounded-2xl disabled:opacity-40 transition-colors"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
