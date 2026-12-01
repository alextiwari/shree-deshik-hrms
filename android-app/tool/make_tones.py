#!/usr/bin/env python3
"""Generates the built-in SDI HRMS tones (each event sounds different).
Run from the repo root:  python3 android-app/tool/make_tones.py
Writes: android-app/assets/sounds/<event>.wav (played inside the app),
        android-app/tool/raw/tone_<event>.wav + alarm tones (copied into res/raw for notifications),
        backend/assets/tones/<event>.wav (company built-in sounds on the server)."""
import os, wave, numpy as np

SR = 22050
def note(name):
    names = {'C': -9, 'C#': -8, 'D': -7, 'D#': -6, 'E': -5, 'F': -4, 'F#': -3, 'G': -2, 'G#': -1, 'A': 0, 'A#': 1, 'B': 2}
    n, o = name[:-1], int(name[-1]); return 440.0 * 2 ** ((names[n] + (o - 4) * 12) / 12)

def env(n, attack=0.005, decay=3.0):
    t = np.arange(n) / SR; a = np.minimum(1, t / attack); return a * np.exp(-t * decay)

def bell(f, dur, decay=2.5, vol=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    parts = [(1, 1.0), (2.0, .5), (3.0, .25), (4.2, .18), (5.4, .1)]
    y = sum(a * np.sin(2 * np.pi * f * k * t) * np.exp(-t * decay * (1 + k * .4)) for k, a in parts)
    return vol * y * np.minimum(1, t / .004)

def marimba(f, dur, vol=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    y = np.sin(2 * np.pi * f * t) * np.exp(-t * 7) + .35 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t * 18)
    return vol * y * np.minimum(1, t / .003)

def pluck(f, dur, vol=1.0):  # harp-like (Karplus–Strong)
    n = int(SR * dur); p = int(SR / f); buf = np.random.uniform(-1, 1, p); out = np.zeros(n)
    for i in range(n): out[i] = buf[i % p]; buf[i % p] = .996 * .5 * (buf[i % p] + buf[(i + 1) % p])
    return vol * out

def square(f, dur, vol=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    y = np.sign(np.sin(2 * np.pi * f * t)) * .5 + .5 * np.sin(2 * np.pi * f * t)
    e = np.minimum(1, t / .005) * np.minimum(1, (dur - t) / .01)
    return vol * y * e

def wood(dur=.12, f=1200, vol=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    return vol * (np.sin(2 * np.pi * f * t) * np.exp(-t * 60) + .4 * np.random.uniform(-1, 1, n) * np.exp(-t * 120))

def ring(dur, vol=1.0):  # classic phone bell: 440+480 with 20 Hz tremolo
    n = int(SR * dur); t = np.arange(n) / SR
    y = (np.sin(2 * np.pi * 440 * t) + np.sin(2 * np.pi * 480 * t)) * (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 20 * t)))
    return vol * y * np.minimum(1, t / .01) * np.minimum(1, (dur - t) / .02)

def seq(parts, total=None):
    """parts: list of (start_seconds, samples)"""
    end = max(s + len(x) / SR for s, x in parts); total = max(total or 0, end + .05)
    out = np.zeros(int(SR * total))
    for s, x in parts: i = int(s * SR); out[i:i + len(x)] += x[:len(out) - i]
    return out

def save(path, y, peak=.85):
    y = y / (np.max(np.abs(y)) + 1e-9) * peak
    fade = int(SR * .02); y[-fade:] *= np.linspace(1, 0, fade)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((y * 32767).astype('<i2').tobytes())

np.random.seed(7)
T = {}
# 1 Good morning – bright bell arpeggio going up
T['good_morning'] = seq([(i * .18, bell(note(n), 1.6, 2.2)) for i, n in enumerate(['C5', 'E5', 'G5', 'C6'])])
# 2 Good afternoon – warm marimba phrase
T['good_afternoon'] = seq([(i * .16, marimba(note(n), .9)) for i, n in enumerate(['G4', 'B4', 'D5', 'G5', 'D5', 'G5'])])
# 3 Punch-in success – "ta-da" chord, twice
T['attendance_success'] = seq([(0, sum(bell(note(n), .5, 6) for n in ['C5', 'E5', 'G5'])), (.22, sum(bell(note(n), 1.1, 3) for n in ['C6', 'E6', 'G6']))])
# 4 Check-out thank you – soft descending harp
T['checkout_thanks'] = seq([(i * .2, pluck(note(n), 1.3)) for i, n in enumerate(['E6', 'C6', 'A5', 'F5', 'C5'])])
# 5 Attendance reminder – xylophone "di-di-dum" ×2
T['attendance_reminder'] = seq([(o + s, marimba(note(n), .6, 1.2)) for o in (0, .9) for s, n in ((0, 'E6'), (.13, 'E6'), (.28, 'A5'))])
# 6 Late alert – urgent two-tone beeps
T['late_alert'] = seq([(i * .22, square(880 if i % 2 == 0 else 660, .18, .7)) for i in range(8)])
# 7 Missing attendance – low double buzz ×3
T['missing_attendance'] = seq([(o + s, square(220, .16, .8)) for o in (0, .55, 1.1) for s in (0, .2)])
# 8 Break – wood blocks + soft chime
T['break_alert'] = seq([(0, wood()), (.18, wood(f=900)), (.36, wood()), (.6, bell(note('A5'), 1.0, 3, .8))])
# 9 Duty ending – Westminster-style chime
T['duty_ending'] = seq([(i * .55, bell(note(n), 1.8, 1.6)) for i, n in enumerate(['E5', 'C5', 'D5', 'G4'])])
# 10 Custom ringtone – classic phone ring ×2
T['custom_ringtone'] = seq([(0, ring(1.0)), (1.3, ring(1.0))], 3.2)
# 11 Announcement – ding-dong
T['announcement'] = seq([(0, bell(note('E5'), 1.2, 2.5)), (.45, bell(note('C5'), 1.5, 2.2))])

# Alarms (loop until stopped): punch-in time and punch-out time sound different
ALARM = {
  'alarm_punch_in': seq([(o + i * .12, marimba(note(n), .5, 1.2)) for o in (0, 1.2) for i, n in enumerate(['C6', 'E6', 'G6', 'C7', 'G6', 'E6'])] + [(o + .8, wood(f=1500)) for o in (0, 1.2)], 2.4),
  'sdi_alarm': seq([(o + i * .3, bell(note(n), 1.1, 2.8)) for o in (0, 1.4) for i, n in enumerate(['G5', 'E5', 'C5', 'E5'])], 2.8),
}

root = os.path.join(os.path.dirname(__file__), '..', '..')
for k, y in T.items():
    save(os.path.join(root, 'android-app/assets/sounds', f'{k}.wav'), y.copy())
    save(os.path.join(root, 'android-app/tool/raw', f'tone_{k}.wav'), y.copy())
    save(os.path.join(root, 'backend/assets/tones', f'{k}.wav'), y.copy())
for k, y in ALARM.items(): save(os.path.join(root, 'android-app/tool/raw', f'{k}.wav'), y.copy(), .95)
print('tones written:', ', '.join(list(T) + list(ALARM)))
