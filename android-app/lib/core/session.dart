import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:local_auth/local_auth.dart';
import 'package:path_provider/path_provider.dart';
import 'api.dart';

/// Remembers who uses this phone (name, ID, photo) for the "Namaste, Ajay" login screen,
/// and the fingerprint-login device key (kept in encrypted storage, released only after a fingerprint / face check).
class Session {
  Session._(); static final Session I = Session._();
  static const _s = FlutterSecureStorage();
  final _auth = LocalAuthentication();
  String? name, code, designation, login; int? deviceId; String? _deviceSecret; File? photo;

  Future<void> load() async {
    name = await _s.read(key: 'p_name'); code = await _s.read(key: 'p_code'); designation = await _s.read(key: 'p_desig'); login = await _s.read(key: 'p_login');
    deviceId = int.tryParse(await _s.read(key: 'dev_id') ?? ''); _deviceSecret = await _s.read(key: 'dev_secret');
    final f = File('${(await getApplicationDocumentsDirectory()).path}/me.jpg'); photo = await f.exists() ? f : null;
  }
  bool get known => code != null;
  bool get fingerprintOn => deviceId != null && _deviceSecret != null;
  @visibleForTesting void fakeDevice() { deviceId = 1; _deviceSecret = 'test'; }

  /// Save profile after login, and cache the profile photo for the login screen.
  Future<void> remember(Map me, String loginId) async {
    final e = me['employee'];
    name = e == null ? (me['display_name'] ?? me['email']) : '${e['first_name'] ?? ''} ${e['last_name'] ?? ''}'.trim(); code = e?['employee_code'] ?? me['login_phone'] ?? me['email']; designation = e?['designation']; login = loginId;
    await _s.write(key: 'p_name', value: name); await _s.write(key: 'p_code', value: code); await _s.write(key: 'p_desig', value: designation ?? ''); await _s.write(key: 'p_login', value: loginId);
    if (e?['photo_file_id'] != null) await cachePhoto(e['photo_file_id']);
  }
  Future<void> cachePhoto(String fileId) async {
    try {
      final r = await http.get(Uri.parse(Api.I.fileUrl(fileId))).timeout(const Duration(seconds: 20));
      if (r.statusCode == 200) { final f = File('${(await getApplicationDocumentsDirectory()).path}/me.jpg'); await f.writeAsBytes(r.bodyBytes); photo = f; }
    } catch (_) {}
  }
  Future<void> forget() async { for (final k in ['p_name', 'p_code', 'p_desig', 'p_login', 'dev_id', 'dev_secret']) { await _s.delete(key: k); } name = code = designation = login = null; deviceId = null; _deviceSecret = null; try { await photo?.delete(); } catch (_) {} photo = null; }

  Future<bool> canUseBiometrics() async { try { return await _auth.isDeviceSupported() && (await _auth.getAvailableBiometrics()).isNotEmpty; } catch (_) { return false; } }
  Future<bool> verify(String reason) async {
    try { return await _auth.authenticate(localizedReason: reason, options: const AuthenticationOptions(biometricOnly: false, stickyAuth: true)); }
    catch (_) { return false; }
  }

  /// Turn on fingerprint login (needs the current password once).
  Future<void> enableFingerprint(String password) async {
    final r = await Api.I.post('/auth/devices', {'password': password, 'device_name': Platform.isAndroid ? 'Android phone' : 'Phone'});
    deviceId = r['device_id']; _deviceSecret = r['device_secret'];
    await _s.write(key: 'dev_id', value: '$deviceId'); await _s.write(key: 'dev_secret', value: _deviceSecret);
  }
  Future<void> disableFingerprint() async {
    if (deviceId != null) { try { await Api.I.post('/auth/devices/$deviceId/revoke'); } catch (_) {} }
    deviceId = null; _deviceSecret = null; await _s.delete(key: 'dev_id'); await _s.delete(key: 'dev_secret');
  }
  /// Fingerprint → token. Returns false if the user cancelled.
  Future<bool> fingerprintLogin() async {
    if (!fingerprintOn || !await verify('Login to SDI HRMS')) return false;
    try { final r = await Api.I.post('/auth/device-login', {'device_id': deviceId, 'device_secret': _deviceSecret}); await Api.I.setToken(r['token']); return true; }
    on ApiException catch (e) { if (e.status == 401) await disableFingerprint(); rethrow; }
  }
  /// Forgot password but fingerprint works → set a new one without the old password.
  Future<void> setPasswordWithFingerprint(String newPassword) async {
    if (!await verify('Confirm it is you to set a new password')) throw ApiException(0, 'Fingerprint not confirmed');
    final r = await Api.I.post('/auth/device-set-password', {'device_id': deviceId, 'device_secret': _deviceSecret, 'new_password': newPassword});
    await Api.I.setToken(r['token']);
  }
}
