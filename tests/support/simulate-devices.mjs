// Simulates field phones sending GPS points through the real API (/me/gps/points) — same call the Android app makes.
const API = process.env.API_URL || 'http://localhost:4000/api'; const PW = process.env.DEMO_PASSWORD;
const people = { 'pm@shreedeshik.demo': [26.7706, 82.1411], 'site@shreedeshik.demo': [26.7698, 82.1399], 'ravi@shreedeshik.demo': [26.7712, 82.1420], 'mohit@shreedeshik.demo': [26.7431, 82.2611], 'ramesh@shreedeshik.demo': [26.7695, 82.1430], 'accounts@shreedeshik.demo': [26.7924, 82.2001], 'hr@shreedeshik.demo': [26.7919, 82.1995] };
for (const [email, [lat, lng]] of Object.entries(people)) {
  const t = (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) })).json()).token;
  const pts = [0, 1, 2].map(i => ({ latitude: lat + (Math.random() - .5) * .0008, longitude: lng + (Math.random() - .5) * .0008, accuracy_m: 6 + Math.round(Math.random() * 14), recorded_at: new Date(Date.now() - (2 - i) * 40000).toISOString(), battery_pct: 40 + Math.round(Math.random() * 50) }));
  const r = await fetch(API + '/me/gps/points', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify({ points: pts }) });
  console.log(email, r.status, await r.text());
}
