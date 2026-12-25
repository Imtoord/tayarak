import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_api/vehicle_choice.dart';

void main() {
  Future<List<String>> show(
    WidgetTester t, {
    List<String> vehicles = const ['MOTORCYCLE', 'TUKTUK', 'CAR'],
    String? chosen = 'TUKTUK',
    Set<String>? online,
    bool open = true,
    double scale = 1,
  }) async {
    final taken = <String>[];
    t.view.physicalSize = const Size(320, 640);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(scale)),
          child: Directionality(
            textDirection: TextDirection.rtl,
            child: Scaffold(
              body: SingleChildScrollView(
                child: VehicleChoice(
                  vehicles: vehicles,
                  chosen: chosen,
                  onChosen: open ? taken.add : null,
                  online: online,
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return taken;
  }

  testWidgets('offers the kinds the region has, and takes another one', (
    t,
  ) async {
    final taken = await show(t, online: {'TUKTUK'});
    expect(find.byType(ChoicePill), findsNWidgets(3));
    expect(find.textContaining('متصل دلوقتي'), findsNothing);
    await t.tap(find.text('عربية'));
    await t.tap(find.text('توك توك'));
    expect(taken, ['CAR'], reason: 'the chosen one again changes nothing');
  });

  testWidgets('says that no Rider with this kind is online, only when known', (
    t,
  ) async {
    await show(t);
    expect(find.textContaining('متصل دلوقتي'), findsNothing);
    await show(t, online: {'MOTORCYCLE'});
    expect(
      find.text(
        'مفيش توك توك متصل دلوقتي. ممكن تستنى أكتر، أو اختار وسيلة تانية.',
      ),
      findsOneWidget,
    );
    await show(t, vehicles: ['TUKTUK'], online: {});
    expect(
      find.text('مفيش توك توك متصل دلوقتي. ممكن تستنى أكتر.'),
      findsOneWidget,
    );
  });

  testWidgets('cannot be changed while a request is sent; fits large text', (
    t,
  ) async {
    final taken = await show(t, open: false, online: {}, scale: 2);
    await t.tap(find.text('عربية'));
    expect(taken, isEmpty);
    expect(t.takeException(), isNull);
  });
}
