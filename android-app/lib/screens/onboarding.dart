import 'dart:io';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'common.dart';
import 'shell.dart';
import '../core/lang.dart';

/// After login: (1) change the temporary password, (2) profile photo, (3) fingerprint login, (4) location consent.
/// Steps already done are skipped; when nothing is left the app opens.
class Onboarding extends StatefulWidget { final Map me; final String? password; const Onboarding({super.key, required this.me, this.password}); @override State<Onboarding> createState() => _S(); }
class _S extends State<Onboarding> {
  late String? password = widget.password; bool busy = false; bool bioAvailable = false; bool fpOn = Session.I.fingerprintOn;
  late bool mustChange = widget.me['must_change_password'] == true;
  late bool needPhoto = widget.me['employee'] != null && widget.me['employee']['photo_file_id'] == null && Session.I.photo == null;
  late bool needConsent = widget.me['employee'] != null && (widget.me['employee']['gps_consent_at'] == null || widget.me['employee']['gps_consent_revoked_at'] != null);
  bool bioAsked = false;
  final cur = TextEditingController(), n1 = TextEditingController(), n2 = TextEditingController();

  @override void initState() { super.initState(); cur.text = password ?? ''; Session.I.canUseBiometrics().then((v) { if (mounted) setState(() => bioAvailable = v); _maybeDone(); }); }
  bool get needBio => bioAvailable && !fpOn && !bioAsked && password != null;
  void _maybeDone() { if (!mustChange && !needPhoto && !needBio && !needConsent && mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const Shell())); }
  Future<void> run(Future<void> Function() f) async { setState(() => busy = true); try { await f(); } catch (e) { if (mounted) toast(context, e.toString(), error: true); } finally { if (mounted) setState(() => busy = false); _maybeDone(); } }

  Future<void> changePw() => run(() async {
    if (n1.text != n2.text) throw ApiException(0, 'Both new passwords must match');
    await Api.I.post('/auth/change-password', {'current_password': cur.text, 'new_password': n1.text});
    password = n1.text; setState(() => mustChange = false); if (mounted) toast(context, L.t('Password changed ✓'));
  });
  Future<void> takePhoto() => run(() async {
    bool gallery = true; try { gallery = (await Api.I.get('/me/attendance/today'))['allow_gallery_photo'] != false; } catch (_) {}
    if (!mounted) return; final x = await pickProfilePhoto(context, allowGallery: gallery);
    if (x == null) return;
    final f = await Api.I.upload('/me/photo', File(x.path)); await Session.I.cachePhoto(f['id']); setState(() => needPhoto = false);
  });
  Future<void> enableBio() => run(() async {
    if (!await Session.I.verify('Confirm your fingerprint to turn on fingerprint login')) return;
    await Session.I.enableFingerprint(password!); setState(() { fpOn = true; bioAsked = true; });
  });
  Future<void> consent() => run(() async { await Api.I.post('/me/gps-consent', {'granted': true}); setState(() => needConsent = false); });

  @override Widget build(BuildContext c) {
    final t = Theme.of(c); final muted = t.colorScheme.onSurfaceVariant;
    Widget page(IconData icon, Color col, String step, String title, String sub, List<Widget> body) => Scaffold(body: SafeArea(child: Constrained(max: 480, child: ListView(padding: const EdgeInsets.fromLTRB(22, 26, 22, 24), children: [
      Text(step, textAlign: TextAlign.center, style: TextStyle(fontSize: 11, letterSpacing: 1.4, fontWeight: FontWeight.w700, color: muted)), const SizedBox(height: 18),
      Center(child: IconBox(icon, col, size: 84)), const SizedBox(height: 16),
      Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)), const SizedBox(height: 6),
      Text(sub, textAlign: TextAlign.center, style: TextStyle(color: muted, height: 1.4)), const SizedBox(height: 22), ...body]))));

    if (mustChange) {
      return page(Icons.key_rounded, Brand.orange, 'FIRST LOGIN · STEP 1', 'Set your own password', L.t('HR ने जो temporary password दिया है, उसे बदलकर अपना password बनाइए। कम से कम 10 अक्षर – अक्षर और अंक दोनों।'), [
        if (password == null) ...[PasswordField(controller: cur, label: 'Temporary password', action: TextInputAction.next), const SizedBox(height: 10)],
        PasswordField(controller: n1, label: 'New password', action: TextInputAction.next), const SizedBox(height: 10), PasswordField(controller: n2, label: 'Confirm new password', onSubmit: changePw), const SizedBox(height: 18),
        FilledButton(onPressed: busy ? null : changePw, child: Text(busy ? 'Saving…' : 'Save password'))]);
    }
    if (needPhoto) {
      return page(Icons.face_retouching_natural, Brand.blue, 'PROFILE PHOTO', 'Take your profile photo', L.t('यह photo HR / Admin system में आपकी profile पर और login screen पर दिखेगी। सामने वाले camera से साफ़ photo लें।'), [
        FilledButton.icon(onPressed: busy ? null : takePhoto, icon: const Icon(Icons.photo_camera_front), label: Text(busy ? 'Uploading…' : 'Add photo')),
        TextButton(onPressed: () { setState(() => needPhoto = false); _maybeDone(); }, child: Text(L.t('Later')))]);
    }
    if (needBio) {
      return page(Icons.fingerprint, Brand.orange, 'FASTER LOGIN', 'Login with fingerprint?', L.t('हर बार password डालने की ज़रूरत नहीं। Password भूल जाएँ तो fingerprint से नया password बना सकेंगे।'), [
        if (Session.I.photo != null) Center(child: Padding(padding: const EdgeInsets.only(bottom: 18), child: Avatar(name: Session.I.name ?? '', file: Session.I.photo, size: 84, ring: Brand.orange))),
        FilledButton.icon(onPressed: busy ? null : enableBio, icon: const Icon(Icons.fingerprint), label: Text(L.t('Turn on fingerprint login'))),
        TextButton(onPressed: () { setState(() => bioAsked = true); _maybeDone(); }, child: Text(L.t('Not now')))]);
    }
    if (needConsent) {
      return page(Icons.location_on_rounded, Brand.ok, 'LOCATION', 'Allow location for attendance', L.t('Punch in / out के समय आपकी सही location दर्ज होगी, और सिर्फ़ punch in से punch out तक काम के दौरान location share होगी। आप इसे कभी भी बंद कर सकते हैं (Me → Profile)।'), [
        FilledButton.icon(onPressed: busy ? null : consent, icon: const Icon(Icons.check), label: Text(L.t('I agree – allow'))),
        TextButton(onPressed: () { setState(() => needConsent = false); _maybeDone(); }, child: Text(L.t('Not now')))]);
    }
    return const Scaffold(body: Center(child: CircularProgressIndicator()));
  }
}
