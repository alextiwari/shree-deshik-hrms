import 'dart:async';
import 'package:geolocator/geolocator.dart';
import 'api.dart';

/// Work-session GPS tracking. Runs ONLY after the employee has given consent and between punch-in and punch-out.
/// On Android it runs as a foreground service with a visible, persistent notification (no covert tracking).
class Tracker {
  Tracker._(); static final Tracker I = Tracker._();
  StreamSubscription<Position>? _sub; final List<Map<String, dynamic>> _buffer = []; Timer? _flush;
  bool get running => _sub != null;

  static Future<Position?> current() => accurate();
  /// True when the last [accurate] call saw only fake (mock) locations — a fake-GPS app is running.
  static bool mockDetected = false;

  /// Best possible fix for a punch: high-accuracy GPS, waiting up to [maxWait] for accuracy ≤ [goodEnoughM] metres.
  /// Returns the most accurate reading received (never a fake / cached location older than 2 minutes).
  static Future<Position?> accurate({double goodEnoughM = 30, Duration maxWait = const Duration(seconds: 15), void Function(double accuracy)? onProgress}) async {
    if (!await Geolocator.isLocationServiceEnabled()) { await Geolocator.openLocationSettings(); if (!await Geolocator.isLocationServiceEnabled()) return null; }
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return null;
    Position? best; var mocks = 0; mockDetected = false;
    try {
      final stream = Geolocator.getPositionStream(locationSettings: AndroidSettings(accuracy: LocationAccuracy.best, distanceFilter: 0, intervalDuration: const Duration(seconds: 1)));
      await for (final pos in stream.timeout(maxWait, onTimeout: (s) => s.close())) {
        if (pos.isMocked) { mocks++; continue; } // ignore fake-GPS apps
        if (best == null || pos.accuracy < best.accuracy) { best = pos; onProgress?.call(pos.accuracy); }
        if (pos.accuracy <= goodEnoughM) break;
      }
    } catch (_) {}
    best ??= await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15))).then<Position?>((v) => v).catchError((_) => null);
    if (best != null && best.isMocked) best = null;
    if (best == null && mocks > 0) mockDetected = true;
    if (best != null && DateTime.now().difference(best.timestamp).inMinutes > 2) return null;
    return best;
  }

  Future<void> start({int intervalSec = 120}) async {
    if (running) return;
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.whileInUse) p = await Geolocator.requestPermission(); // user may choose "Allow all the time"
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return;
    final settings = AndroidSettings(accuracy: LocationAccuracy.high, distanceFilter: 25, intervalDuration: Duration(seconds: intervalSec),
      foregroundNotificationConfig: const ForegroundNotificationConfig(notificationTitle: 'Work session location active', notificationText: 'Shared with your company until you punch out', enableWakeLock: false));
    _sub = Geolocator.getPositionStream(locationSettings: settings).listen((pos) {
      _buffer.add({'latitude': pos.latitude, 'longitude': pos.longitude, 'accuracy_m': pos.accuracy, 'recorded_at': pos.timestamp.toUtc().toIso8601String()});
    });
    _flush = Timer.periodic(const Duration(seconds: 90), (_) => flush());
  }
  Future<void> flush() async {
    if (_buffer.isEmpty) return; final batch = List<Map<String, dynamic>>.from(_buffer);
    try { await Api.I.post('/me/gps/points', {'points': batch}); _buffer.removeRange(0, batch.length); }
    on ApiException catch (e) { if (e.status == 409 || e.status == 403) { await stop(); } } // session ended / consent withdrawn → stop
    catch (_) {/* offline: keep buffer, retry later */}
  }
  Future<void> stop() async { await _sub?.cancel(); _sub = null; _flush?.cancel(); _flush = null; _buffer.clear(); }
}
