import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api.dart';
import '../core/branding.dart';
import '../core/format.dart';
import '../core/session.dart';
import '../core/tracking.dart';
import '../ui/widgets.dart';
import 'leave.dart';
import 'more.dart';

/// Home: punch in / out with GPS + selfie, duty tracking status, things waiting for me, announcements.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Map<String, dynamic>? status, profile, today;
  List<dynamic> news = [];
  int awaiting = 0;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final r = await Future.wait([
        Api.I.get('/me/today-status'),
        Api.I.get('/me/profile'),
        Api.I.get('/attendance/me', {'month': ym(DateTime.now())}),
        Api.I.get('/announcements'),
        if (Session.I.isManager) Api.I.get('/leave/requests', {'awaitingMe': 'true'}),
      ]);
      final month = r[2] as Map;
      final days = (month['days'] as List).cast<Map>();
      if (!mounted) return;
      setState(() {
        status = Map<String, dynamic>.from(r[0] as Map);
        profile = Map<String, dynamic>.from(r[1] as Map);
        today = Map<String, dynamic>.from(days.firstWhere((d) => d['date'] == ymd(DateTime.now()), orElse: () => {}));
        news = (r[3] as List).take(3).toList();
        awaiting = r.length > 4 ? (r[4] as List).length : 0;
      });
    } catch (e) {
      if (mounted) toast(context, e.toString(), bad: true);
    }
  }

  /// GPS consent is asked once, with a clear explanation; it can be withdrawn any time in Profile
  Future<bool> _consent() async {
    if (profile?['gps_consent'] == true) return true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Location for attendance'),
        content: const Text('To mark attendance, the app records your location when you punch in and out, and every few minutes while you are on duty.\n\n'
            '• Tracking happens only between punch-in and punch-out, with a visible notification.\n'
            '• It stops automatically when you punch out.\n'
            '• Your manager and HR can see it; it is deleted after the company’s retention period.\n'
            '• You can withdraw consent any time in Profile – GPS attendance then stops.'),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Not now')), FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('I agree'))],
      ),
    );
    if (ok != true) return false;
    await Api.I.post('/me/gps-consent', {'consent': true});
    profile?['gps_consent'] = true;
    return true;
  }

  Future<void> punch(bool punchIn) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      if (!await _consent()) return;
      final perm = await DutyTracker.ensurePermission();
      if (perm != null) {
        if (mounted) toast(context, perm, bad: true);
        return;
      }
      final fix = await DutyTracker.currentFix();
      if (fix.isMocked) {
        if (mounted) toast(context, 'A mock-location app is active – turn it off to mark attendance', bad: true);
        return;
      }
      final selfie = await ImagePicker().pickImage(source: ImageSource.camera, preferredCameraDevice: CameraDevice.front, maxWidth: 900, imageQuality: 70);
      if (!punchIn) await DutyTracker.I.flush(); // last points before the session closes
      final r = await Api.I.multipart(punchIn ? '/attendance/punch-in' : '/attendance/punch-out', {
        'lat': fix.latitude.toStringAsFixed(6),
        'lng': fix.longitude.toStringAsFixed(6),
        'accuracyM': fix.accuracy.round().toString(),
        'source': 'android',
      }, [if (selfie != null) Upload('selfie', selfie.path, 'image/jpeg')]);
      final m = Map<String, dynamic>.from(r as Map);
      if (punchIn && m['trackingActive'] == true) await DutyTracker.I.start(pingIntervalSec: m['pingIntervalSec'] as int?);
      if (!punchIn) await DutyTracker.I.stop();
      final flags = (m['flags'] as List?)?.cast<String>() ?? [];
      if (mounted) {
        toast(context, punchIn
            ? 'Punched in at ${fmtTime(m['punch_in_at'])}${flags.contains('outside_geofence') ? ' – outside the site area, your manager will see this' : ''}'
            : 'Punched out at ${fmtTime(m['punch_out_at'])} – tracking stopped. Thank you!');
      }
      await load();
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message, bad: true);
    } catch (e) {
      if (mounted) toast(context, 'Could not get your location: $e', bad: true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = Branding.I;
    final inNow = status?['punchedIn'] == true && status?['punchedOut'] != true;
    final done = status?['punchedOut'] == true;
    final hour = DateTime.now().hour;
    return RefreshIndicator(
      onRefresh: load,
      child: ListView(children: [
        Container(
          color: b.secondary,
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
          child: Row(children: [
            logo(h: 36),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${Session.I.name.split(' ').first}', style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700)),
                Text('${profile?['code'] ?? ''} · ${profile?['site_name'] ?? profile?['department'] ?? ''}', style: const TextStyle(color: Colors.white70)),
              ]),
            ),
            IconButton(icon: const Icon(Icons.notifications_outlined, color: Colors.white), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const NotificationsScreen()))),
          ]),
        ),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Text(fmtDate(ymd(DateTime.now())), style: const TextStyle(fontWeight: FontWeight.w700)),
                const Spacer(),
                if (today?['status'] != null) StatusChip(statusLabel(today!['status'] as String?).toLowerCase()),
              ]),
              const SizedBox(height: 6),
              if (status?['offDay'] == true) Text('Today is a holiday / weekly off', style: TextStyle(color: b.muted)),
              if (status?['onLeave'] == true) Text('You are on approved leave today', style: TextStyle(color: b.muted)),
              if (today?['workedMin'] != null && (today!['workedMin'] as num) > 0) Text('Worked ${hm(today!['workedMin'] as num)}'),
              const SizedBox(height: 12),
              if (!done)
                FilledButton.icon(
                  onPressed: busy ? null : () => punch(!inNow),
                  style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(64), backgroundColor: inNow ? b.danger : b.primary),
                  icon: Icon(inNow ? Icons.logout : Icons.fingerprint, size: 28),
                  label: Text(busy ? 'Please wait…' : inNow ? 'Punch out' : 'Punch in', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                )
              else
                Text('Duty completed for today ✔', style: TextStyle(color: b.success, fontWeight: FontWeight.w700)),
              const SizedBox(height: 10),
              ListenableBuilder(
                listenable: DutyTracker.I,
                builder: (_, __) {
                  final t = DutyTracker.I;
                  if (!t.active) return Text(inNow ? 'Location tracking is not running – open the app again or check location permission.' : 'Location is used only while you are on duty.', style: TextStyle(color: b.muted, fontSize: 12));
                  return Row(children: [
                    Icon(Icons.my_location, size: 16, color: b.success),
                    const SizedBox(width: 6),
                    Expanded(child: Text('Duty tracking on · ${t.lastSent == null ? 'waiting for first fix' : 'last sent ${fmtTime(t.lastSent!.toIso8601String())}'}${t.queue.length > 0 ? ' · ${t.queue.length} waiting (offline)' : ''}', style: const TextStyle(fontSize: 12))),
                  ]);
                },
              ),
            ]),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Wrap(spacing: 8, runSpacing: 8, children: [
            ActionChip(avatar: Icon(Icons.emergency, color: b.danger), label: const Text('Emergency leave'), onPressed: () => emergencyLeave(context)),
            ActionChip(avatar: const Icon(Icons.receipt_long), label: const Text('Expense'), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ExpensesScreen()))),
            ActionChip(avatar: const Icon(Icons.edit_note), label: const Text('Work log'), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const WorkLogScreen()))),
            ActionChip(avatar: const Icon(Icons.payments_outlined), label: const Text('Payslips'), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PayslipsScreen()))),
          ]),
        ),
        if (awaiting > 0)
          Card(
            color: b.warning.withValues(alpha: 0.1),
            child: ListTile(
              leading: Icon(Icons.how_to_reg, color: b.warning),
              title: Text('$awaiting leave request(s) waiting for your approval'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ApprovalsScreen())).then((_) => load()),
            ),
          ),
        if (news.isNotEmpty) const Section('Announcements'),
        for (final a in news)
          Card(
            child: ListTile(
              leading: Icon((a as Map)['pinned'] == true ? Icons.push_pin : Icons.campaign_outlined, color: b.primary),
              title: Text(a['title'] as String, style: TextStyle(fontWeight: a['is_read'] == true ? FontWeight.normal : FontWeight.w700)),
              subtitle: Text(a['body'] as String, maxLines: 3, overflow: TextOverflow.ellipsis),
              onTap: () {
                Api.I.post('/announcements/${a['id']}/read').catchError((_) => null);
                showDialog(context: context, builder: (c) => AlertDialog(title: Text(a['title'] as String), content: SingleChildScrollView(child: Text(a['body'] as String))));
              },
            ),
          ),
        const SizedBox(height: 24),
      ]),
    );
  }
}
