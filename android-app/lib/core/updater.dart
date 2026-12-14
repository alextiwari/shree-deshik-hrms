import 'dart:io';
import 'package:flutter/material.dart';
import 'lang.dart';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'api.dart';
import 'theme.dart';

/// In-app update: when a newer app is on the server, show "Update" → download → Android install screen (one tap on Install).
/// If the admin made the new version mandatory, the dialog cannot be closed.
class Updater {
  static const int appBuild = int.fromEnvironment('APP_BUILD', defaultValue: 0);
  static String get appVersion => appBuild == 0 ? 'dev' : verName(appBuild);
  /// Same rule as the server (updates.ts verName): up to build 110 → 1.1.N, then 1.2.1, 1.2.2 … (1.2.99 → 1.3.1).
  static String verName(int b) { if (b <= 110) return '1.1.$b'; final i = b - 111; return '1.${2 + i ~/ 99}.${i % 99 + 1}'; }
  static DateTime? _lastCheck; static bool _open = false;

  /// [manual] = from the "Check for update" button (also says "You are up to date").
  static Future<void> check(BuildContext context, {bool manual = false}) async {
    if (_open) return;
    if (!manual && _lastCheck != null && DateTime.now().difference(_lastCheck!).inMinutes < 30) return;
    _lastCheck = DateTime.now();
    Map v;
    try { v = Map.from(await Api.I.get('/public/app-version')); } catch (e) { if (manual && context.mounted) _snack(context, 'Could not check for updates: $e'); return; }
    final latest = (v['build'] ?? 0) as int;
    if (v['available'] != true || latest <= appBuild || appBuild == 0) { if (manual && context.mounted) _snack(context, 'You have the latest version (v$appVersion) ✓'); return; }
    final mandatory = appBuild < ((v['min_build'] ?? 0) as int);
    if (!context.mounted) return;
    _open = true;
    await showDialog(context: context, barrierDismissible: !mandatory, builder: (_) => PopScope(canPop: !mandatory, child: _UpdateDialog(info: v, mandatory: mandatory)));
    _open = false;
  }
  static void _snack(BuildContext c, String m) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(m)));
}

class _UpdateDialog extends StatefulWidget { final Map info; final bool mandatory; const _UpdateDialog({required this.info, required this.mandatory}); @override State<_UpdateDialog> createState() => _UState(); }
class _UState extends State<_UpdateDialog> {
  double? progress; String? error; bool done = false; String? path;
  Future<void> download() async {
    setState(() { progress = 0; error = null; });
    try {
      final req = http.Request('GET', Uri.parse('${Api.I.server}${widget.info['apk_url']}'));
      final res = await http.Client().send(req).timeout(const Duration(seconds: 30));
      if (res.statusCode != 200) throw Exception('Server returned ${res.statusCode}');
      final total = res.contentLength ?? 0; var got = 0;
      final dir = await getTemporaryDirectory(); final f = File('${dir.path}/SDI-HRMS-${widget.info['build']}.apk'); final sink = f.openWrite();
      await for (final chunk in res.stream) { sink.add(chunk); got += chunk.length; if (total > 0 && mounted) setState(() => progress = got / total); }
      await sink.close();
      if (got < 1000000) throw Exception('Download incomplete');
      path = f.path; setState(() => done = true);
      await install();
    } catch (e) { if (mounted) setState(() { error = '$e'; progress = null; }); }
  }
  Future<void> install() async {
    final r = await OpenFilex.open(path!, type: 'application/vnd.android.package-archive');
    if (r.type != ResultType.done && mounted) setState(() => error = 'Allow "Install unknown apps" for SDI HRMS in phone settings, then press Install again. (${r.message})');
  }
  @override Widget build(BuildContext c) => AlertDialog(
    icon: const Icon(Icons.system_update, color: Brand.orange, size: 40),
    title: Text(L.t(widget.mandatory ? 'Update required' : 'New update available')),
    content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Version ${widget.info['version']} (you have ${Updater.appVersion})', style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 4), Text(L.t(widget.mandatory ? 'This update is required – update before using the app.' : 'A new update is available.'), style: const TextStyle(fontSize: 13)),
      if ('${widget.info['notes'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${widget.info['notes']}', style: const TextStyle(fontSize: 12.5))),
      if (progress != null && !done) ...[const SizedBox(height: 14), LinearProgressIndicator(value: progress == 0 ? null : progress, color: Brand.orange), const SizedBox(height: 4), Text(progress == 0 ? L.t('Starting…') : 'Downloading ${(progress! * 100).round()}%', style: const TextStyle(fontSize: 12))],
      if (done) Padding(padding: const EdgeInsets.only(top: 12), child: Text(L.t('Downloaded ✓ – press Install on the next screen.'), style: const TextStyle(fontSize: 12.5))),
      if (error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(error!, style: const TextStyle(color: Brand.err, fontSize: 12))),
    ]),
    actions: [
      if (!widget.mandatory) TextButton(onPressed: progress != null && !done ? null : () => Navigator.pop(c), child: Text(L.t('Later'))),
      if (done) FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: install, child: Text(L.t('Install')))
      else FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(0, 44)), onPressed: progress != null ? null : download, icon: const Icon(Icons.download), label: Text(L.t('Update'))),
    ]);
}
