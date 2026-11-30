import 'package:flutter/material.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../core/api.dart';
import '../core/theme.dart';
import 'common.dart';
import 'tasks.dart';
import 'owner.dart';
import 'admin.dart';
import '../core/lang.dart';

/// (90) Voice assistant "Shree": press the button, speak (Hindi / English), Shree answers in voice and text —
/// always with the asking person's own rights.
final _stt = SpeechToText(); bool _ready = false; final _tts = FlutterTts(); bool _ttsReady = false;

Future<void> openShree(BuildContext context, {void Function(int)? goTab}) => showModalBottomSheet(context: context, isScrollControlled: true, useSafeArea: true,
  builder: (_) => FractionallySizedBox(heightFactor: .86, child: ShreeChat(goTab: goTab)));

class ShreeButton extends StatelessWidget {
  final void Function(int)? goTab; const ShreeButton({super.key, this.goTab});
  @override Widget build(BuildContext c) => FloatingActionButton.extended(heroTag: 'shree', backgroundColor: Brand.navy, foregroundColor: Colors.white, onPressed: () => openShree(c, goTab: goTab),
    icon: const Icon(Icons.graphic_eq), label: const Text('Shree', style: TextStyle(fontWeight: FontWeight.w800)));
}

class ShreeChat extends StatefulWidget { final void Function(int)? goTab; const ShreeChat({super.key, this.goTab}); @override State<ShreeChat> createState() => _ShreeState(); }
class _ShreeState extends State<ShreeChat> {
  final List<Map<String, dynamic>> msgs = []; final input = TextEditingController(); final scroll = ScrollController();
  bool listening = false, thinking = false, speak = true; String partial = '';
  static const examplesEn = ['How many present today?', 'Who is at Ayodhya?', 'My tasks', 'My leave balance', "Today's meetings", 'Cement stock at Sanjan'];
  static const examples = ['आज कितने लोग आए?', 'Ayodhya पर कौन है?', 'मेरे task बताओ', 'मेरी छुट्टी कितनी बची है?', 'आज की meetings', 'Sanjan पर cement कितना है?'];

  @override void initState() { super.initState(); _initTts(); msgs.add({'me': false, 'text': L.t('नमस्ते! मैं Shree हूँ 🙏 Mic दबाकर बोलिए या लिखिए।')}); }
  @override void dispose() { _stt.cancel(); _tts.stop(); super.dispose(); }
  Future<void> _initTts() async {
    if (_ttsReady) return;
    final enL = L.lang.value == 'en'; try { await _tts.setLanguage(enL ? 'en-IN' : 'hi-IN'); await _tts.setSpeechRate(0.48); await _tts.setPitch(1.08);
      final voices = await _tts.getVoices; if (voices is List) { final f = voices.cast<dynamic>().firstWhere((v) => '${v['locale']}'.startsWith(enL ? 'en' : 'hi') && '${v['name']}'.toLowerCase().contains('female'), orElse: () => null); if (f != null) await _tts.setVoice({'name': '${f['name']}', 'locale': '${f['locale']}'}); }
      _ttsReady = true; } catch (_) {}
  }
  void _down() => WidgetsBinding.instance.addPostFrameCallback((_) { if (scroll.hasClients) scroll.animateTo(scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut); });

  Future<void> listen() async {
    if (listening) { await _stt.stop(); return; }
    await _tts.stop();
    try {
      if (!_ready) _ready = await _stt.initialize(onStatus: (s) { if (s == 'done' || s == 'notListening') { if (mounted && listening) { setState(() => listening = false); if (partial.trim().isNotEmpty) { final q = partial; partial = ''; send(q); } } } }, onError: (_) { if (mounted) setState(() => listening = false); });
      if (!_ready) { if (mounted) toast(context, L.t('Microphone की permission दें'), error: true); return; }
      setState(() { listening = true; partial = ''; });
      await _stt.listen(onResult: (r) { if (mounted) setState(() => partial = r.recognizedWords); }, localeId: L.lang.value == 'en' ? 'en_IN' : 'hi_IN', listenFor: const Duration(seconds: 20), pauseFor: const Duration(seconds: 3),
        listenOptions: SpeechListenOptions(partialResults: true, listenMode: ListenMode.confirmation, cancelOnError: true));
    } catch (e) { if (mounted) { setState(() => listening = false); toast(context, '$e', error: true); } }
  }

  Future<void> send(String q) async {
    if (q.trim().isEmpty) return;
    setState(() { msgs.add({'me': true, 'text': q.trim()}); thinking = true; input.clear(); }); _down();
    try {
      final r = Map<String, dynamic>.from(await Api.I.post('/assistant/ask', {'text': q.trim(), 'lang': L.lang.value}));
      if (!mounted) return; setState(() { msgs.add({'me': false, 'text': r['reply'], 'action': r['action']}); thinking = false; }); _down();
      if (speak) { try { await _tts.speak('${r['reply']}'.replaceAll(RegExp(r'[✓✅❌⏳👤👍🙏⛔🎂🎉]'), '')); } catch (_) {} }
    } catch (e) { if (mounted) setState(() { msgs.add({'me': false, 'text': '${L.t('माफ़ कीजिए, अभी server से जवाब नहीं मिला')}: $e'}); thinking = false; }); }
  }

  void _act(Map a) {
    Widget? page;
    if (a['type'] == 'task' && a['id'] != null) page = TaskDetailPage(id: a['id'] as int);
    if (a['type'] == 'open') page = {'tasks': const TasksPage(), 'meetings': const MeetingsPage(), 'approvals': const ApprovalsPage()}[a['page']];
    if (a['type'] == 'meeting') page = const MeetingsPage();
    if (a['type'] == 'go') { Navigator.pop(context); widget.goTab?.call((a['tab'] ?? 0) as int); return; }
    if (page != null) Navigator.push(context, MaterialPageRoute(builder: (_) => page!));
  }

  @override Widget build(BuildContext c) {
    final t = Theme.of(c);
    return Column(children: [
      Container(padding: const EdgeInsets.fromLTRB(16, 14, 8, 10), decoration: const BoxDecoration(gradient: LinearGradient(colors: [Brand.navy, Brand.navy3]), borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
        child: Row(children: [const CircleAvatar(backgroundColor: Brand.orange, child: Icon(Icons.graphic_eq, color: Colors.white)), const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Shree', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800)), Text(L.t('आपकी assistant'), style: TextStyle(color: Colors.white70, fontSize: 12))])),
          IconButton(tooltip: speak ? L.t('आवाज़ बंद') : L.t('आवाज़ चालू'), icon: Icon(speak ? Icons.volume_up : Icons.volume_off, color: Colors.white), onPressed: () { setState(() => speak = !speak); if (!speak) _tts.stop(); }),
          IconButton(icon: const Icon(Icons.close, color: Colors.white), onPressed: () => Navigator.pop(c))])),
      Expanded(child: ListView(controller: scroll, padding: const EdgeInsets.all(12), children: [
        for (final m in msgs) Align(alignment: m['me'] == true ? Alignment.centerRight : Alignment.centerLeft, child: Container(
          constraints: BoxConstraints(maxWidth: MediaQuery.of(c).size.width * .8), margin: const EdgeInsets.symmetric(vertical: 4), padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: m['me'] == true ? Brand.orange : t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(16)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${m['text']}', style: TextStyle(fontSize: 15.5, color: m['me'] == true ? Colors.white : null)),
            if (m['action'] is Map && (m['action'] as Map)['type'] != null) TextButton(onPressed: () => _act(m['action'] as Map), child: Text(L.t('खोलें →')))]))),
        if (thinking) Align(alignment: Alignment.centerLeft, child: Padding(padding: EdgeInsets.all(8), child: Text(L.t('Shree सोच रही है…'), style: TextStyle(fontStyle: FontStyle.italic)))),
        if (listening) Align(alignment: Alignment.centerRight, child: Padding(padding: const EdgeInsets.all(8), child: Text(partial.isEmpty ? L.t('सुन रही हूँ…') : partial, style: const TextStyle(color: Brand.orange, fontWeight: FontWeight.w700)))),
        if (msgs.length <= 1) Padding(padding: const EdgeInsets.only(top: 12), child: Wrap(spacing: 6, runSpacing: 6, children: [for (final e in (L.lang.value == 'en' ? examplesEn : examples)) ActionChip(label: Text(e), onPressed: () => send(e))])),
      ])),
      SafeArea(top: false, child: Padding(padding: EdgeInsets.fromLTRB(10, 6, 10, MediaQuery.of(c).viewInsets.bottom + 8), child: Row(children: [
        Expanded(child: TextField(controller: input, textInputAction: TextInputAction.send, onSubmitted: send, decoration: InputDecoration(hintText: L.t('लिखें…'), isDense: true))),
        const SizedBox(width: 6),
        IconButton(icon: const Icon(Icons.send, color: Brand.blue), onPressed: () => send(input.text)),
        GestureDetector(onTap: listen, child: AnimatedContainer(duration: const Duration(milliseconds: 250), width: listening ? 64 : 56, height: listening ? 64 : 56,
          decoration: BoxDecoration(shape: BoxShape.circle, color: listening ? Brand.err : Brand.orange, boxShadow: [BoxShadow(color: Brand.orange.withValues(alpha: .4), blurRadius: listening ? 20 : 8)]),
          child: Icon(listening ? Icons.stop : Icons.mic, color: Colors.white, size: 30))),
      ]))),
    ]);
  }
}
