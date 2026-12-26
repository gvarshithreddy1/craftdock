import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowClockwise,
  MagnifyingGlass,
  PaperPlaneTilt,
  Pause,
  Play,
  TerminalWindow,
  Trash,
} from '@phosphor-icons/react';
import { api, buildConsoleWsUrl } from '../../lib/api';
import { cn } from '../../lib/cn';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Input } from '../ui/Input';
import { useToast } from '../ui/Toast';

const QUICK_COMMANDS = ['list', 'tps', 'save-all', 'time set day', 'weather clear', 'whitelist list'];

function classifyLogLine(line: string): string {
  if (/ERROR|FATAL|Exception|Caused by/i.test(line)) return 'text-destructive';
  if (/WARN/i.test(line)) return 'text-warning';
  if (/AutoModpack|joined the game|Done \(/i.test(line)) return 'text-accent-bright';
  if (/^>\s/.test(line)) return 'text-info';
  return 'text-foreground/90';
}

export function ConsoleTab({
  serverId,
  isRunning,
}: {
  serverId: string;
  isRunning: boolean;
}) {
  const { notify } = useToast();
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filter, setFilter] = useState('');
  const [command, setCommand] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);

  const wsRef = useRef<WebSocket | null>(null);
  const logBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const url = buildConsoleWsUrl(serverId);
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onerror = () => setConnected(false);

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; line?: string; message?: string };
        if (msg.type === 'log' && typeof msg.line === 'string') {
          setLines((prev) => [...prev.slice(-499), msg.line!]);
        } else if (msg.type === 'error' && msg.message) {
          setLines((prev) => [...prev.slice(-499), `[ERROR] ${msg.message}`]);
        }
      } catch {
        // ignore
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [serverId, reconnectSeq]);

  useEffect(() => {
    if (!autoScroll || !logBoxRef.current) return;
    logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
  }, [lines, autoScroll]);

  const visibleLines = useMemo(() => {
    if (!filter.trim()) return lines;
    const q = filter.toLowerCase();
    return lines.filter((l) => l.toLowerCase().includes(q));
  }, [lines, filter]);

  const dispatchCommand = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setLines((prev) => [...prev.slice(-499), `> ${trimmed}`]);
    setHistory((prev) => [trimmed, ...prev.slice(0, 29)]);
    setHistIdx(-1);
    setCommand('');

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'command', command: trimmed }));
    } else {
      try {
        const res = await api.sendCommand(serverId, trimmed);
        if (res.output) {
          setLines((prev) => [...prev.slice(-499), res.output]);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Command failed', 'error');
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    dispatchCommand(command);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = Math.min(history.length - 1, histIdx + 1);
      setHistIdx(next);
      setCommand(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx <= 0) {
        setHistIdx(-1);
        setCommand('');
      } else {
        const next = histIdx - 1;
        setHistIdx(next);
        setCommand(history[next]);
      }
    }
  };

  return (
    <Card className="space-y-6">
      {/* Console Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <TerminalWindow className="h-6 w-6 text-accent" weight="duotone" aria-hidden="true" />
          <h3 className="font-heading text-2xl font-bold text-foreground">Live Server Console</h3>
          <Badge tone={connected ? 'accent' : 'warning'}>
            {connected ? 'Stream Connected' : 'Disconnected'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full sm:w-64">
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter log lines..."
              aria-label="Filter console output"
              leftIcon={<MagnifyingGlass className="h-4 w-4" weight="bold" />}
              className="min-h-[42px] py-2 text-sm"
            />
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setAutoScroll((v) => !v)}
            leftIcon={
              autoScroll ? (
                <Pause className="h-4 w-4" weight="bold" />
              ) : (
                <Play className="h-4 w-4" weight="fill" />
              )
            }
          >
            {autoScroll ? 'Pause Scroll' : 'Auto Scroll'}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setReconnectSeq((n) => n + 1)}
            leftIcon={<ArrowClockwise className="h-4 w-4" weight="bold" />}
          >
            Reconnect
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLines([])}
            leftIcon={<Trash className="h-4 w-4" weight="duotone" />}
          >
            Clear
          </Button>
        </div>
      </div>

      {/* Terminal Well */}
      <div
        ref={logBoxRef}
        role="log"
        aria-live="off"
        className="h-[460px] overflow-y-auto rounded-2xl bg-well border border-border/45 p-6 font-mono text-xs sm:text-sm leading-7"
      >
        {visibleLines.length === 0 ? (
          <p className="text-muted-foreground">
            {lines.length === 0
              ? 'Waiting for server output... Start the server to watch live startup logs and player activity.'
              : 'No log lines match your current filter.'}
          </p>
        ) : (
          visibleLines.map((line, i) => (
            <div key={`${i}-${line.slice(0, 18)}`} className={cn('whitespace-pre-wrap break-words', classifyLogLine(line))}>
              {line}
            </div>
          ))
        )}
      </div>

      {/* Quick Command Chips */}
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground mr-2">
          Quick:
        </span>
        {QUICK_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            disabled={!isRunning}
            onClick={() => dispatchCommand(cmd)}
            className="min-h-[36px] rounded-xl bg-well border border-border/40 px-3.5 py-1.5 font-mono text-xs text-muted-foreground hover:text-foreground hover:border-accent/50 transition-colors disabled:opacity-40"
          >
            /{cmd}
          </button>
        ))}
      </div>

      {/* Command Input */}
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-4">
        <Input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!isRunning}
          placeholder={
            isRunning
              ? 'Enter a Minecraft console command (ArrowUp/Down for history)...'
              : 'Start server to send console commands'
          }
          aria-label="Server console command"
          className="font-mono flex-1"
        />
        <Button
          type="submit"
          disabled={!isRunning || !command.trim()}
          rightIcon={<PaperPlaneTilt className="h-4 w-4" weight="duotone" />}
        >
          Send Command
        </Button>
      </form>
    </Card>
  );
}
