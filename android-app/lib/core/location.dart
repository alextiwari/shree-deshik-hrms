import 'dart:async';
import 'package:geolocator/geolocator.dart';
import 'api.dart';

/// Work-session GPS tracking. Runs ONLY after the employee has given consent and between punch-in and punch-out.
/// On Android it runs as a foreground service with a visible, persistent notification (no covert tracking).
class Tracker {
  Tracker._(); static final Tracker I = Tracker._();
  StreamSubscription<Position>? _sub; final List<Map<String, dynamic>> _buffer = []; Timer? _flush;
  bool get running => _sub != null;

  static Future<Position?> current() async {
    if (!await Geolocator.isLocationServiceEnabled()) return null;
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) return null;
    return Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15)));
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
