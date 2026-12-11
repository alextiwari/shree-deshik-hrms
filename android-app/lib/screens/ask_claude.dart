import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import 'common.dart';

/// Free "Ask Claude" for Admin / Super Admin (same as the website button): app guide + live status
/// (versions, last update, open errors – no personal data) + the question → copied and opened in Claude.ai.
class AskClaudePage extends StatefulWidget { const AskClaudePage({super.key}); @override State<AskClaudePage> createState() => _AskClaudeState(); }
class _AskClaudeState extends State<AskClaudePage> {
  final q = TextEditingController(); bool busy = false;
  static const examples = ['Update fail kyun hua?', 'System Errors mein yeh error kya hai, kaise theek karein?', 'Kisi employee ko Admin rights kaise dein?', 'Payroll lock kaise karte hain?', 'Leave approval hierarchy kaise set karein?'];
  @override void dispose() { q.dispose(); super.dispose(); }

  Future<void> ask() async {
    final question = q.text.trim();
    if (question.isEmpty) { toast(context, L.t('Write your question first'), error: true); return; }
    setState(() => busy = true);
    try {
      final r = await Api.I.get('/help/claude-context');
      final prompt = '${r['text']}\n\nQUESTION FROM THE ADMIN:\n$question';
      await Clipboard.setData(ClipboardData(text: prompt));
      final full = 'https://claude.ai/new?q=${Uri.encodeComponent(prompt)}';
      final short = full.length >= 14000;
      final url = short ? 'https://claude.ai/new?q=${Uri.encodeComponent('$question\n\n(App details: paste)')}' : full;
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
      if (!mounted) return;
      toast(context, short ? L.t('Claude opened – paste the app details and press Send') : L.t('Claude opened – press Send'));
      q.clear();
    } catch (e) { if (mounted) toast(context, '$e', error: true); }
    finally { if (mounted) setState(() => busy = false); }
  }

  @override Widget build(BuildContext c) => Scaffold(
    appBar: AppBar(title: Text(L.t('Ask Claude'))),
    body: ListView(padding: const EdgeInsets.all(16), children: [
      Text(L.t('Ask anything about the app, an update or a problem. Claude.ai opens with the app details, versions and current errors (no Aadhaar, PAN, phone or other personal data). Free – needs a Claude.ai login.'), style: const TextStyle(fontSize: 13)),
      const SizedBox(height: 14),
      TextField(controller: q, minLines: 3, maxLines: 6, decoration: InputDecoration(labelText: L.t('Your question'), hintText: 'e.g. Kal raat ka update fail kyun hua?', border: const OutlineInputBorder())),
      const SizedBox(height: 10),
      Wrap(spacing: 6, runSpacing: 6, children: [for (final x in examples) ActionChip(label: Text(x, style: const TextStyle(fontSize: 12)), onPressed: () => setState(() => q.text = x))]),
      const SizedBox(height: 18),
      FilledButton.icon(onPressed: busy ? null : ask, icon: const Icon(Icons.auto_awesome), label: Text(busy ? L.t('Opening…') : L.t('Ask in Claude'))),
    ]));
}
