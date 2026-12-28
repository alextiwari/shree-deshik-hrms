import 'dart:collection';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:http/http.dart' as http;
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/lang.dart';
import '../core/theme.dart';
import '../core/updater.dart';
import 'common.dart';

/// The complete website (every menu, every edit) inside the app, already logged in. It is the same page as on the computer, so
/// anything added there is here at once. The website tells which menu groups this person has (admin-web/lib/app-bridge.ts);
/// the app shows them in its own bottom bar, so there is one frame only.
class Office {
  Office._();
  /// Off in widget tests (no web view there).
  static bool supported = !kIsWeb && Platform.isAndroid && !Platform.environment.containsKey('FLUTTER_TEST');
  static Widget? testPage;
  static final groups = ValueNotifier<List<String>>(const []);
  static final active = ValueNotifier<String?>(null);
  static final badge = ValueNotifier<int>(0);
  static InAppWebViewController? _web;

  /// Same rights as the website's own check (Shell.tsx): people without any of these only have the employee app.
  static const _rights = ['visitors.manage', 'meetings.request', 'employees.read', 'attendance.read', 'payroll.run', 'expenses.read_all', 'assets.manage', 'branding.manage', 'roles.manage', 'leave.manage', 'approvals.act', 'crm.leads.own', 'crm.leads.all', 'crm.bookings', 'crm.receipts', 'crm.inventory', 'loan.manage', 'loan.work'];
  static bool allowed(List perms) => perms.contains('*') || _rights.any(perms.contains);

  /// Open (or close) the pages of one menu group on the website.
  static Future<void> open(String group) async { try { await _web?.evaluateJavascript(source: 'window.sdiGroup && window.sdiGroup(${jsonEncode(group)})'); } catch (_) {} }
  /// Phone Back key: closes a window or menu on the page, else goes one page back. False = nothing left to go back to.
  static Future<bool> back() async {
    final w = _web; if (w == null) return false;
    try { if (await w.evaluateJavascript(source: 'window.sdiBack ? window.sdiBack() : false') == true) return true; if (await w.canGoBack()) { await w.goBack(); return true; } } catch (_) {}
    return false;
  }
  static Future<void> reload() async { try { await _web?.reload(); } catch (_) {} }
  static void reset() { groups.value = const []; active.value = null; badge.value = 0; _web = null; }
}

class OfficeWeb extends StatefulWidget { final Future<void> Function() onLogout; const OfficeWeb({super.key, required this.onLogout}); @override State<OfficeWeb> createState() => _OfficeState(); }
class _OfficeState extends State<OfficeWeb> {
  String? _tok; bool loading = true, failed = false, out = false; int gen = 0; Brightness? _last;
  String get server => Api.I.server; String get origin => Uri.parse(server).origin;

  @override void initState() { super.initState(); L.lang.addListener(_lang); }
  @override void dispose() { L.lang.removeListener(_lang); Office._web = null; Future.microtask(Office.reset); super.dispose(); }
  /// Language chosen in the app → the website follows (and the other way round, see sdiLang).
  Future<void> _lang() async { try { await Office._web?.evaluateJavascript(source: "if ((localStorage.getItem('sdi.lang') || 'en') !== '${L.lang.value}') { localStorage.setItem('sdi.lang', '${L.lang.value}'); location.reload(); }"); } catch (_) {} }
  @override void didChangeDependencies() { super.didChangeDependencies(); final b = Theme.of(context).brightness; final first = _last == null; if (b == _last) return; _last = b;
    if (!first) { final m = b == Brightness.dark ? 'dark' : 'light'; Office._web?.evaluateJavascript(source: "if (localStorage.getItem('sdi.mode') !== '$m') { localStorage.setItem('sdi.mode', '$m'); location.reload(); }").catchError((_) => null); } }

  Future<void> _logout() async { if (out) return; out = true; await widget.onLogout(); }
  bool _own(Uri? u) => u != null && u.hasScheme && u.scheme.startsWith('http') && u.origin == origin;

  /// Link from the page: our file → download and open on the phone; our page → same screen; anything else (call, WhatsApp, map) → its own app.
  Future<void> _go(String url) async {
    final u = Uri.tryParse(url); if (u == null) return;
    if (_own(u)) { if (u.path.startsWith('/api/')) { await _file(u); } else { await Office._web?.loadUrl(urlRequest: URLRequest(url: WebUri(url))); } return; }
    try { await launchUrl(u, mode: LaunchMode.externalApplication); } catch (_) { if (mounted) toast(context, L.t('Could not open this link'), error: true); }
  }
  Future<void> _file(Uri u) async {
    if (mounted) toast(context, L.t('Opening file…'));
    try {
      final r = await http.get(u, headers: {if (Api.I.token != null) 'Authorization': 'Bearer ${Api.I.token}'}).timeout(const Duration(seconds: 90));
      if (r.statusCode != 200) throw Exception('${r.statusCode}');
      final cd = r.headers['content-disposition'] ?? ''; final type = (r.headers['content-type'] ?? '').split(';').first.trim();
      var name = RegExp('filename="?([^";]+)"?').firstMatch(cd)?.group(1) ?? '';
      if (name.isEmpty) { const ext = {'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx'}; name = 'file-${DateTime.now().millisecondsSinceEpoch}.${ext[type] ?? 'bin'}'; }
      await _open(r.bodyBytes, name);
    } catch (_) { if (mounted) toast(context, L.t('File could not be opened'), error: true); }
  }
  Future<void> _open(List<int> bytes, String name) async {
    var safe = name; try { safe = Uri.decodeComponent(name); } catch (_) {}
    safe = safe.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
    final f = File('${(await getTemporaryDirectory()).path}/$safe'); await f.writeAsBytes(bytes, flush: true);
    final r = await OpenFilex.open(f.path);
    if (r.type != ResultType.done && mounted) toast(context, L.t('No app on this phone can open this file'), error: true);
  }

  void _handlers(InAppWebViewController w) {
    w.addJavaScriptHandler(handlerName: 'sdiMenu', callback: (a) { if (a.isEmpty || a.first is! Map) return null; final m = a.first as Map;
      final g = [for (final x in (m['groups'] as List? ?? const [])) if (x is Map) '${x['name']}'];
      if (!listEquals(g, Office.groups.value)) Office.groups.value = g;
      Office.active.value = m['active'] as String?; Office.badge.value = (m['badge'] as num?)?.toInt() ?? 0; return null; });
    w.addJavaScriptHandler(handlerName: 'sdiOpen', callback: (a) { if (a.isNotEmpty) _go('${a.first}'); return null; });
    w.addJavaScriptHandler(handlerName: 'sdiSave', callback: (a) async { try { final m = a.first as Map; await _open(base64Decode('${m['data']}'), '${m['name']}'); } catch (_) { if (mounted) toast(context, L.t('File could not be opened'), error: true); } return null; });
    w.addJavaScriptHandler(handlerName: 'sdiLang', callback: (a) { final l = '${a.isEmpty ? '' : a.first}'; if (L.names.containsKey(l) && l != L.lang.value) L.set(l); return null; });
    w.addJavaScriptHandler(handlerName: 'sdiMode', callback: (a) { final m = '${a.isEmpty ? '' : a.first}'; if (m == 'dark' || m == 'light') Brand.setModeKey(m); return null; });
  }

  @override Widget build(BuildContext c) {
    final cs = Theme.of(c).colorScheme; final dark = Theme.of(c).brightness == Brightness.dark;
    if (Office.testPage != null) return Office.testPage!;
    if (Api.I.token != null) _tok = Api.I.token; // a new login key (password changed) opens the page again with it
    // login, language and dark mode are set before the page starts; only for our own server
    final boot = "if (location.origin === ${jsonEncode(origin)}) { localStorage.setItem('sdi.token', ${jsonEncode(_tok ?? '')}); "
        "if (!sessionStorage.getItem('sdi.app')) { sessionStorage.setItem('sdi.app', '1'); localStorage.setItem('sdi.lang', ${jsonEncode(L.lang.value)}); localStorage.setItem('sdi.mode', '${dark ? 'dark' : 'light'}'); } }";
    return ColoredBox(color: cs.surface, child: SafeArea(bottom: false, child: Stack(children: [
      if (!failed) InAppWebView(key: ValueKey('$gen-${_tok.hashCode}'),
        initialUrlRequest: URLRequest(url: WebUri('$server/')),
        initialUserScripts: UnmodifiableListView<UserScript>([UserScript(source: boot, injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START)]),
        initialSettings: InAppWebViewSettings(applicationNameForUserAgent: 'SDIApp/${Updater.appBuild}', useShouldOverrideUrlLoading: true, useOnDownloadStart: true, mediaPlaybackRequiresUserGesture: false,
          supportZoom: false, geolocationEnabled: true, allowFileAccess: false, allowContentAccess: true, mixedContentMode: MixedContentMode.MIXED_CONTENT_NEVER_ALLOW),
        onWebViewCreated: (w) { Office._web = w; _handlers(w); },
        shouldOverrideUrlLoading: (w, a) async {
          final u = a.request.url; if (u == null || !a.isForMainFrame) return NavigationActionPolicy.ALLOW;
          if (_own(u) && u.path.startsWith('/login')) { _logout(); return NavigationActionPolicy.CANCEL; }
          if (_own(u) && !u.path.startsWith('/api/')) return NavigationActionPolicy.ALLOW;
          if (u.scheme == 'about' || u.scheme == 'blob') return NavigationActionPolicy.ALLOW;
          _go(u.toString()); return NavigationActionPolicy.CANCEL; },
        onUpdateVisitedHistory: (w, u, _) { if (_own(u) && u!.path.startsWith('/login')) _logout(); },
        onDownloadStartRequest: (w, r) { if (r.url.scheme.startsWith('http')) _go(r.url.toString()); },
        onPermissionRequest: (w, r) async {
          if (r.origin.host != Uri.parse(server).host) return PermissionResponse(resources: r.resources, action: PermissionResponseAction.DENY);
          final need = [if (r.resources.contains(PermissionResourceType.CAMERA) || r.resources.contains(PermissionResourceType.CAMERA_AND_MICROPHONE)) Permission.camera, if (r.resources.contains(PermissionResourceType.MICROPHONE) || r.resources.contains(PermissionResourceType.CAMERA_AND_MICROPHONE)) Permission.microphone];
          final got = need.isEmpty ? <Permission, PermissionStatus>{} : await need.request();
          return PermissionResponse(resources: r.resources, action: got.values.every((s) => s.isGranted) ? PermissionResponseAction.GRANT : PermissionResponseAction.DENY); },
        onGeolocationPermissionsShowPrompt: (w, o) async { final ok = Uri.tryParse(o)?.host == Uri.parse(server).host && await Permission.locationWhenInUse.request().isGranted; return GeolocationPermissionShowPromptResponse(origin: o, allow: ok, retain: false); },
        onLoadStop: (w, _) { if (mounted && loading) setState(() => loading = false); },
        onReceivedError: (w, r, _) { if (r.isForMainFrame == true && mounted) setState(() { failed = true; loading = false; }); },
        // the phone closed the page to save memory → open it again
        onRenderProcessGone: (w, _) { if (mounted) setState(() { gen++; loading = true; }); }),
      if (loading && !failed) ColoredBox(color: cs.surface, child: const Center(child: CircularProgressIndicator(color: Brand.orange))),
      if (failed) Center(child: Padding(padding: const EdgeInsets.all(28), child: Column(mainAxisSize: MainAxisSize.min, children: [
        Icon(Icons.wifi_off_rounded, size: 46, color: cs.onSurfaceVariant), const SizedBox(height: 12), Text(L.t('No internet connection'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)), const SizedBox(height: 16),
        FilledButton.icon(style: FilledButton.styleFrom(minimumSize: const Size(160, 48)), onPressed: () => setState(() { failed = false; loading = true; gen++; }), icon: const Icon(Icons.refresh), label: Text(L.t('Try again')))]))),
    ])));
  }
}
