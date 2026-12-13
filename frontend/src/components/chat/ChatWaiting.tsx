import React, { useEffect, useRef, useState } from 'react';
import './ChatWaiting.css';

// Danoa may or may not search, so no line claims a search is running.
const LINES = ['دارم فکر می‌کنم…', 'ایده‌هام رو مرتب می‌کنم…', 'دنبال بهترین جوابم…', 'دارم جوابت رو می‌چینم…'];
const LATE_LINE = 'یه کم طول کشید، ولی حواسم بهت هست…';
const LINE_MS = 3200;
const LATE_AFTER_MS = 15000;
const HINT_AFTER_MS = 1200;
const REFILL_MS = 750;
const BALLS = 5;

// The wait is drawn by two places in a row (before and after the server accepts
// the message), so the score and the clock survive that hand-over.
const HANDOVER_MS = 1500;
let carried = { score: 0, startedAt: 0, leftAt: 0 };

const cheer = (score: number) => {
  const count = score.toLocaleString('fa-IR', { useGrouping: false });
  if (score >= 20) return `${count} تا! قهرمان گوله‌ها شدی`;
  if (score >= 10) return `${count} تا! چه سرعتی داری`;
  return `${count} تا ترکوندی!`;
};

interface Ball { id: number; color: number; popped: boolean }

/** The wait before the first word: loading dots that are also balls a child can pop. */
export const ChatWaiting: React.FC = () => {
  const [score, setScore] = useState(() => (Date.now() - carried.leftAt < HANDOVER_MS ? carried.score : 0));
  const startedAt = useRef(Date.now() - carried.leftAt < HANDOVER_MS ? carried.startedAt : Date.now());
  const [waited, setWaited] = useState(() => Date.now() - startedAt.current);
  const [balls, setBalls] = useState<Ball[]>(() => Array.from({ length: BALLS }, (_, id) => ({ id, color: id, popped: false })));
  const nextId = useRef(BALLS);
  const refills = useRef(new Set<number>());
  const scoreRef = useRef(score);
  scoreRef.current = score;

  useEffect(() => {
    const pending = refills.current;
    const clock = window.setInterval(() => setWaited(Date.now() - startedAt.current), 400);
    return () => {
      window.clearInterval(clock);
      pending.forEach((timer) => window.clearTimeout(timer));
      carried = { score: scoreRef.current, startedAt: startedAt.current, leftAt: Date.now() };
    };
  }, []);

  const pop = (ball: Ball) => {
    if (ball.popped) return;
    setScore((value) => value + 1);
    navigator.vibrate?.(8);
    setBalls((current) => current.map((item) => (item.id === ball.id ? { ...item, popped: true } : item)));
    const timer = window.setTimeout(() => {
      refills.current.delete(timer);
      const id = nextId.current++;
      setBalls((current) => current.map((item) => (item.id === ball.id ? { id, color: ball.color, popped: false } : item)));
    }, REFILL_MS);
    refills.current.add(timer);
  };

  const line = waited > LATE_AFTER_MS ? LATE_LINE : LINES[Math.min(LINES.length - 1, Math.floor(waited / LINE_MS))];

  return (
    <div className="chat-waiting" dir="rtl">
      <span className="visually-hidden" role="status">دارم فکر می‌کنم…</span>
      {/* A toy for the wait; nothing here is needed to use the chat. */}
      <div aria-hidden="true">
        <p key={line} className="chat-waiting__line">{line}</p>
        <div className="chat-waiting__balls">
          {balls.map((ball, position) => (
            <button
              key={ball.id}
              type="button"
              tabIndex={-1}
              className={`chat-waiting__ball chat-waiting__ball--${ball.color + 1} ${ball.popped ? 'is-popped' : ''}`}
              style={{ ['--i' as string]: position }}
              onPointerDown={() => pop(ball)}
            >
              <b />
              {ball.popped ? <><i /><i /><i /><i /><i /><i /></> : null}
            </button>
          ))}
        </div>
        <small key={score > 0 ? 'score' : 'hint'} className={`chat-waiting__note ${score > 0 || waited > HINT_AFTER_MS ? 'is-shown' : ''}`}>
          {score > 0 ? cheer(score) : 'تا آماده بشه، گوله‌ها رو بترکون!'}
        </small>
      </div>
    </div>
  );
};

export default ChatWaiting;
