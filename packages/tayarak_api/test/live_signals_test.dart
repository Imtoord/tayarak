import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// The service, with lines that a test holds open.
class Service {
  final lines = <StreamController<List<int>>>[];
  final tokens = <String?>[];
  int sessions = 0, closed = 0, status = 200, aborted = 0;

  /// The line gets no answer.
  bool never = false;

  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient.streaming((r, _) async {
      http.StreamedResponse json(Object value) => http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode(value))),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
      final path = r.url.path;
      if (path.endsWith('login')) {
        sessions++;
        return json({
          'accessToken': '$sessions' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('me')) {
        return json({
          'id': 'person-$sessions',
          'displayName': 'تجريبي',
          'role': 'CUSTOMER',
        });
      }
      if (path.endsWith('live-signals')) {
        tokens.add(r.headers['Authorization']);
        if (never) {
          unawaited(
            (r as http.AbortableRequest).abortTrigger!.then((_) => aborted++),
          );
          return Completer<http.StreamedResponse>().future;
        }
        if (status != 200) {
          return http.StreamedResponse(const Stream.empty(), status);
        }
        final line = StreamController<List<int>>(onCancel: () => closed++);
        lines.add(line);
        return http.StreamedResponse(line.stream, 200);
      }
      return http.StreamedResponse(const Stream.empty(), 404);
    }),
  );

  Future<void> signIn() =>
      api.login('+10000000000', 'synthetic password', requiredRole: 'CUSTOMER');
  void say(String text) => lines.last.add(utf8.encode(text));
}

void main() {
  late Service service;
  late LiveSignals line;
  late List<LiveSignal> heard;

  Future<void> open(WidgetTester t) async {
    service = Service();
    await service.signIn();
    line = LiveSignals(service.api);
    heard = [];
    line.signals.listen(heard.add);
    await t.pump();
    await t.pump(const Duration(milliseconds: 1));
    await t.pump();
  }

  Future<void> ready(WidgetTester t) async {
    service.say('event: ready\ndata: {}\n\n');
    await t.pump();
  }

  Future<void> close(WidgetTester t) async {
    line.dispose();
    await t.pump(const Duration(minutes: 2));
    service.api.close();
  }

  testWidgets('tells of changes, moves and offers that are over', (t) async {
    await open(t);
    expect([service.lines.length, line.connected], [1, false]);
    await ready(t);
    expect(line.connected, isTrue);
    expect(heard, hasLength(1), reason: 'read once: what was missed is unsaid');
    service
      ..say(': beat\n\nevent: chan')
      ..say('ge\ndata: {"gone":"offer-1"}\n\nevent: position\ndata: {}\n\n')
      ..say('event: other\ndata: {}\n\nevent: change\ndata: not json\n\n');
    await t.pump();
    expect(
      [for (final one in heard.skip(1)) (one.position, one.gone)],
      [(false, 'offer-1'), (true, null)],
    );
    await close(t);
  });

  testWidgets(
    'a line that breaks opens again, sooner first, and is not told as open meanwhile',
    (t) async {
      await open(t);
      await ready(t);
      service.status = 503;
      unawaited(service.lines.last.close());
      await t.pump();
      expect(line.connected, isFalse);
      await t.pump(const Duration(seconds: 1));
      expect(service.tokens, hasLength(2));
      await t.pump(const Duration(seconds: 1));
      expect(service.tokens, hasLength(2), reason: 'two seconds this time');
      await t.pump(const Duration(seconds: 1));
      expect(service.tokens, hasLength(3));
      service.status = 200;
      await t.pump(const Duration(seconds: 5));
      await t.pump();
      expect(service.lines, hasLength(2));
      heard.clear();
      await ready(t);
      expect([line.connected, heard.length], [true, 1]);
      await close(t);
    },
  );

  testWidgets('a line that does not open in time is given up', (t) async {
    await open(t);
    expect(service.aborted, 0);
    service.never = true;
    await service.lines.last.close();
    await t.pump(const Duration(minutes: 1));
    await t.pump(const Duration(seconds: 12));
    await t.pump();
    expect(service.tokens.length, greaterThan(1));
    expect(service.aborted, greaterThan(0));
    line.dispose();
    service.api.close();
  });

  testWidgets('a silent line counts as broken; a beat keeps it', (t) async {
    await open(t);
    await ready(t);
    for (var i = 0; i < 4; i++) {
      await t.pump(const Duration(seconds: 20));
      service.say(': beat\n\n');
      await t.pump();
    }
    expect([service.lines.length, line.connected], [1, true]);
    await t.pump(LiveSignals.silence);
    expect(line.connected, isFalse);
    await t.pump(const Duration(seconds: 1));
    await t.pump();
    expect(service.lines, hasLength(2));
    await close(t);
  });

  testWidgets('is closed in the background and opens on the way back', (
    t,
  ) async {
    await open(t);
    await ready(t);
    void to(List<AppLifecycleState> states) =>
        states.forEach(t.binding.handleAppLifecycleStateChanged);
    to([AppLifecycleState.inactive]);
    await t.pump();
    expect(line.connected, isTrue, reason: 'a notice pulled down over it');
    to([AppLifecycleState.hidden, AppLifecycleState.paused]);
    await t.pump(const Duration(minutes: 5));
    expect(
      [line.connected, service.closed, service.lines.length],
      [false, 1, 1],
    );
    to([
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]);
    await t.pump(const Duration(milliseconds: 1));
    await t.pump();
    expect(service.lines, hasLength(2));
    await close(t);
  });

  testWidgets('belongs to the person who is signed in', (t) async {
    await open(t);
    await ready(t);
    await service.signIn();
    await t.pump(const Duration(milliseconds: 1));
    await t.pump();
    expect(service.closed, 1);
    expect(service.tokens, ['Bearer ${'1' * 43}', 'Bearer ${'2' * 43}']);
    await service.api.logout();
    await t.pump(const Duration(minutes: 5));
    expect([service.closed, service.tokens.length], [2, 2]);
    await close(t);
  });
}
