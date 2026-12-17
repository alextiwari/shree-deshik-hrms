import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'lang.dart';

/// Shree's voice: a calm, professional Indian woman's voice from the phone's own (free) text-to-speech.
/// The person can pick another voice in Me → Shree's voice; the choice is kept on the phone.
class ShreeVoice {
  static const _store = FlutterSecureStorage();
  static String? _saved; static String? _loadedLang;
  static String locale() { final l = L.lang.value; return l == 'en' ? 'en-IN' : l == 'gu' ? 'gu-IN' : 'hi-IN'; }
  // Google voices: "hi-in-x-hia-local", "hi-in-x-hic-network" … – a / c are women's voices, d / e men's. Samsung / others say "female".
  static const _female = ['-x-hia', '-x-hic', '-x-ena', '-x-enc', '-x-gua', '-x-guc', 'female', 'swara', 'kalpana', 'lekha', 'heera', 'neerja', 'aditi'];
  static const _male = ['-x-hid', '-x-hie', '-x-end', '-x-ene', '-x-gud', 'male'];
  static bool isFemale(String n) { final s = n.toLowerCase(); return _female.any(s.contains) && !(_male.any(s.contains) && !s.contains('female')); }

  static Future<List<Map<String, String>>> voices(FlutterTts tts) async {
    final loc = locale().toLowerCase(); final out = <Map<String, String>>[];
    try { final v = await tts.getVoices; if (v is List) for (final x in v) { final m = Map<String, dynamic>.from(x as Map); final l = '${m['locale']}'.toLowerCase().replaceAll('_', '-'); if (l.startsWith(loc.substring(0, 2))) out.add({'name': '${m['name']}', 'locale': '${m['locale']}'}); } } catch (_) {}
    out.sort((a, b) { final fa = isFemale(a['name']!) ? 0 : 1, fb = isFemale(b['name']!) ? 0 : 1; if (fa != fb) return fa - fb; final la = a['name']!.contains('network') ? 0 : 1, lb = b['name']!.contains('network') ? 0 : 1; return la - lb; });
    return out;
  }
  /// Set language, voice, a natural pace and pitch on any FlutterTts instance.
  static bool _rateLoaded = false;
  static Future<void> apply(FlutterTts tts) async {
    if (!_rateLoaded) { await loadRate(); _rateLoaded = true; }
    if (_loadedLang != L.lang.value) { try { _saved = await _store.read(key: 'shree_voice_${L.lang.value}'); } catch (_) {} _loadedLang = L.lang.value; }
    try {
      await tts.setLanguage(locale()); await tts.setSpeechRate(rate); await tts.setPitch(1.0); await tts.awaitSpeakCompletion(false);
      final vs = await voices(tts); if (vs.isEmpty) return;
      final pick = vs.firstWhere((v) => v['name'] == _saved, orElse: () => vs.firstWhere((v) => isFemale(v['name']!), orElse: () => vs.first));
      await tts.setVoice({'name': pick['name']!, 'locale': pick['locale']!});
    } catch (_) {}
  }
  /// Speaking speed (0.5 = normal on Android). Kept on the phone.
  static double rate = 0.5;
  static Future<void> loadRate() async { try { final r = double.tryParse(await _store.read(key: 'shree_rate') ?? ''); if (r != null && r >= 0.35 && r <= 0.7) rate = r; } catch (_) {} }
  static Future<void> saveRate(double r) async { rate = r; try { await _store.write(key: 'shree_rate', value: '$r'); } catch (_) {} }

  /// Turn a written answer into how a person would say it: "₹2,50,000" → "2 लाख 50 हज़ार रुपये", bullets and line
  /// breaks → small pauses, emojis and symbols left out.
  static String natural(String t, [String? lang]) {
    final l = lang ?? L.lang.value; final en = l == 'en', gu = l == 'gu';
    final rs = en ? 'rupees' : gu ? 'રૂપિયા' : 'रुपये', crW = en ? 'crore' : gu ? 'કરોડ' : 'करोड़', lW = en ? 'lakh' : gu ? 'લાખ' : 'लाख', kW = en ? 'thousand' : gu ? 'હજાર' : 'हज़ार';
    String words(num v) { var n = v.round(); final p = <String>[]; final cr = n ~/ 10000000; n %= 10000000; final lk = n ~/ 100000; n %= 100000; final th = n ~/ 1000; n %= 1000;
      if (cr > 0) p.add('$cr $crW'); if (lk > 0) p.add('$lk $lW'); if (th > 0) p.add('$th $kW'); if (n > 0 || p.isEmpty) p.add('$n'); return p.join(' '); }
    var s = t.replaceAllMapped(RegExp(r'₹\s?([\d.]+)\s?Cr\b', caseSensitive: false), (m) => '${m[1]} $crW $rs')
      .replaceAllMapped(RegExp(r'₹\s?([\d.]+)\s?L\b'), (m) => '${m[1]} $lW $rs')
      .replaceAllMapped(RegExp(r'₹\s?([\d,]+(?:\.\d+)?)'), (m) => '${words(num.tryParse(m[1]!.replaceAll(',', '')) ?? 0)} $rs')
      .replaceAllMapped(RegExp(r'(\d+)%'), (m) => en ? '${m[1]} percent' : '${m[1]} प्रतिशत');
    s = s.replaceAll(RegExp(r'[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}✓✔✗•*#_|]', unicode: true), ' ')
      .replaceAll(RegExp(r'\s*[–—]\s*'), ', ').replaceAll(RegExp(r'\s*\n+\s*'), '. ').replaceAll(RegExp(r'\.\s*\.'), '.').replaceAll(RegExp(r'\s+'), ' ').replaceAllMapped(RegExp(r'\s+([,.!?।])'), (m) => m[1]!);
    return s.trim();
  }
  static Future<void> choose(String name) async { _saved = name; _loadedLang = L.lang.value; await _store.write(key: 'shree_voice_${L.lang.value}', value: name); }
}

/// Me → Shree's voice: hear each voice and keep the one you like.
class VoicePicker extends StatefulWidget { const VoicePicker({super.key}); @override State<VoicePicker> createState() => _VoicePickerState(); }
class _VoicePickerState extends State<VoicePicker> {
  final tts = FlutterTts(); List<Map<String, String>> list = []; String? cur; bool loading = true;
  @override void initState() { super.initState(); _load(); }
  @override void dispose() { tts.stop(); super.dispose(); }
  Future<void> _load() async { await tts.setLanguage(ShreeVoice.locale()); final v = await ShreeVoice.voices(tts); cur = await const FlutterSecureStorage().read(key: 'shree_voice_${L.lang.value}'); if (mounted) setState(() { list = v; loading = false; }); }
  String get sample => L.lang.value == 'en' ? 'Namaste, I am Shree. Your attendance is complete. Have a great day.' : L.lang.value == 'gu' ? 'નમસ્તે, હું શ્રી છું. તમારી હાજરી પૂરી થઈ.' : 'नमस्ते, मैं श्री हूँ। आपकी attendance पूरी हुई। आपका दिन शुभ हो।';
  Future<void> play(Map<String, String> v) async { await tts.stop(); await tts.setLanguage(ShreeVoice.locale()); await tts.setSpeechRate(ShreeVoice.rate); await tts.setPitch(1.0); await tts.setVoice(v); await tts.speak(sample); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t("Shree's voice"))), body: loading ? const Center(child: CircularProgressIndicator()) : list.isEmpty
    ? Padding(padding: const EdgeInsets.all(24), child: Text(L.t('इस phone में इस भाषा की आवाज़ नहीं मिली। Play Store से "Speech Services by Google" update करें, फिर दोबारा खोलें।')))
    : ListView(padding: const EdgeInsets.all(12), children: [
      Card(child: Padding(padding: const EdgeInsets.fromLTRB(14, 10, 14, 4), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(L.t('Speed'), style: const TextStyle(fontWeight: FontWeight.w700)),
        Slider(value: ShreeVoice.rate, min: 0.38, max: 0.62, divisions: 12, label: ShreeVoice.rate.toStringAsFixed(2), onChanged: (x) => setState(() => ShreeVoice.rate = x), onChangeEnd: (x) async { await ShreeVoice.saveRate(x); final v = list.firstWhere((e) => e['name'] == cur, orElse: () => list.first); play(v); }),
        Text(L.t('Voices marked "needs internet" sound the most natural.'), style: const TextStyle(fontSize: 12)),
      ]))),
      Padding(padding: const EdgeInsets.fromLTRB(6, 4, 6, 10), child: Text(L.t('▶ दबाकर सुनें, पसंद वाली आवाज़ चुनें। "Woman" वाली आवाज़ें ऊपर हैं।'))),
      for (final v in list) Card(child: ListTile(
        leading: Icon(ShreeVoice.isFemale(v['name']!) ? Icons.face_3 : Icons.face, color: ShreeVoice.isFemale(v['name']!) ? Colors.deepOrange : null),
        title: Text(ShreeVoice.isFemale(v['name']!) ? L.t('Woman') : L.t('Voice')), subtitle: Text('${v['name']}${v['name']!.contains('network') ? ' · ${L.t('needs internet')}' : ''}', style: const TextStyle(fontSize: 11.5)),
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [IconButton(icon: const Icon(Icons.play_circle_fill), onPressed: () => play(v)), Radio<String>(value: v['name']!, groupValue: cur, onChanged: (x) async { await ShreeVoice.choose(x!); setState(() => cur = x); play(v); })]),
        onTap: () async { await ShreeVoice.choose(v['name']!); setState(() => cur = v['name']); play(v); }))]));
}
