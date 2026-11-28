'use client';
import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Mic } from 'lucide-react';
import { session } from '@/lib/api';
import { toast } from './ui';

export const EVENTS: [string, string][] = [['greeting_morning', 'Good morning'], ['greeting_afternoon', 'Good afternoon'], ['greeting_evening', 'Good evening'], ['check_in_success', 'Punch-in success'], ['check_out_thanks', 'Punch-out thank you'],
  ['late_alert', 'Late alert'], ['missing_attendance', 'Attendance not marked'], ['break_alert', 'Break alert'], ['duty_end', 'Duty ending'], ['leave_update', 'Leave update'], ['task_assigned', 'New task'], ['approval_request', 'Approval needed'], ['reminder', 'Reminders'], ['announcement', 'Announcements']];
export const CATS: [string, string][] = [['greeting', 'Greeting'], ['check_in', 'Check-in'], ['check_out', 'Check-out'], ['late', 'Late'], ['missing_attendance', 'Missing attendance'], ['break', 'Break'], ['duty_end', 'Duty end'], ['leave', 'Leave'], ['task', 'Task'], ['approval', 'Approval'], ['general', 'General'], ['ringtone', 'Ringtone']];

/** plays a protected sound file (fetched with the login token) */
export function PlayButton({ id }: { id: number }) {
  const a = useRef<HTMLAudioElement | null>(null); const [on, setOn] = useState(false);
  useEffect(() => () => { a.current?.pause(); if (a.current?.src) URL.revokeObjectURL(a.current.src); }, []);
  async function toggle() {
    if (on) { a.current?.pause(); setOn(false); return; }
    try {
      if (!a.current) {
        const r = await fetch(`/api/v1/sounds/${id}/file`, { headers: { Authorization: `Bearer ${session()?.accessToken}` } }); if (!r.ok) throw new Error('Could not load the sound');
        a.current = new Audio(URL.createObjectURL(await r.blob())); a.current.onended = () => setOn(false);
      }
      await a.current.play(); setOn(true);
    } catch (e: any) { toast(e.message || 'Playback blocked by the browser', 'bad'); }
  }
  return <button type="button" className="icon-btn" onClick={toggle} aria-label={on ? 'Stop' : 'Play'}>{on ? <Square size={15} /> : <Play size={15} />}</button>;
}

/** record a short voice clip in the browser (where the browser allows the microphone) */
export function Recorder({ onDone }: { onDone: (f: File, seconds: number) => void }) {
  const rec = useRef<MediaRecorder | null>(null); const [sec, setSec] = useState<number | null>(null); const t0 = useRef(0);
  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
      const chunks: Blob[] = []; const r = new MediaRecorder(stream, { mimeType: type }); rec.current = r; t0.current = Date.now();
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => { stream.getTracks().forEach((x) => x.stop()); const s = Math.round((Date.now() - t0.current) / 100) / 10; onDone(new File(chunks, `recording.${type === 'audio/webm' ? 'webm' : 'ogg'}`, { type }), s); setSec(null); };
      r.start(); setSec(0); const tick = setInterval(() => { const s = Math.floor((Date.now() - t0.current) / 1000); setSec(s); if (s >= 30) { clearInterval(tick); r.state === 'recording' && r.stop(); } if (r.state !== 'recording') clearInterval(tick); }, 250);
    } catch { toast('Microphone not available (blocked or no microphone)', 'bad'); }
  }
  return sec == null ? <button type="button" className="btn sm" onClick={start}><Mic size={14} />Record (max 30 s)</button>
    : <button type="button" className="btn bad sm" onClick={() => rec.current?.stop()}><Square size={14} />Stop · {sec}s</button>;
}
