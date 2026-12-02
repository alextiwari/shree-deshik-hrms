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
    out.sort((a, b) { final fa = isFemale(a['name']!) ? 0 : 1, fb = isFemale(b['name']!) ? 0 : 1; if (fa != fb) return fa - fb; final la = a['name']!.contains('local') ? 0 : 1, lb = b['name']!.contains('local') ? 0 : 1; return la - lb; });
    return out;
  }
  /// Set language, voice, a natural pace and pitch on any FlutterTts instance.
  static Future<void> apply(FlutterTts tts) async {
    if (_loadedLang != L.lang.value) { try { _saved = await _store.read(key: 'shree_voice_${L.lang.value}'); } catch (_) {} _loadedLang = L.lang.value; }
    try {
      await tts.setLanguage(locale()); await tts.setSpeechRate(0.46); await tts.setPitch(1.0); await tts.awaitSpeakCompletion(false);
      final vs = await voices(tts); if (vs.isEmpty) return;
      final pick = vs.firstWhere((v) => v['name'] == _saved, orElse: () => vs.firstWhere((v) => isFemale(v['name']!), orElse: () => vs.first));
      await tts.setVoice({'name': pick['name']!, 'locale': pick['locale']!});
    } catch (_) {}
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
  Future<void> play(Map<String, String> v) async { await tts.stop(); await tts.setLanguage(ShreeVoice.locale()); await tts.setSpeechRate(0.46); await tts.setPitch(1.0); await tts.setVoice(v); await tts.speak(sample); }
  @override Widget build(BuildContext c) => Scaffold(appBar: AppBar(title: Text(L.t("Shree's voice"))), body: loading ? const Center(child: CircularProgressIndicator()) : list.isEmpty
    ? Padding(padding: const EdgeInsets.all(24), child: Text(L.t('इस phone में इस भाषा की आवाज़ नहीं मिली। Play Store से "Speech Services by Google" update करें, फिर दोबारा खोलें।')))
    : ListView(padding: const EdgeInsets.all(12), children: [
      Padding(padding: const EdgeInsets.fromLTRB(6, 4, 6, 10), child: Text(L.t('▶ दबाकर सुनें, पसंद वाली आवाज़ चुनें। "Woman" वाली आवाज़ें ऊपर हैं।'))),
      for (final v in list) Card(child: ListTile(
        leading: Icon(ShreeVoice.isFemale(v['name']!) ? Icons.face_3 : Icons.face, color: ShreeVoice.isFemale(v['name']!) ? Colors.deepOrange : null),
        title: Text(ShreeVoice.isFemale(v['name']!) ? L.t('Woman') : L.t('Voice')), subtitle: Text('${v['name']}${v['name']!.contains('network') ? ' · ${L.t('needs internet')}' : ''}', style: const TextStyle(fontSize: 11.5)),
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [IconButton(icon: const Icon(Icons.play_circle_fill), onPressed: () => play(v)), Radio<String>(value: v['name']!, groupValue: cur, onChanged: (x) async { await ShreeVoice.choose(x!); setState(() => cur = x); play(v); })]),
        onTap: () async { await ShreeVoice.choose(v['name']!); setState(() => cur = v['name']); play(v); }))]));
}
