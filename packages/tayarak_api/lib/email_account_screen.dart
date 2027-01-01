import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'account_screens.dart';
import 'google_account.dart';
import 'l10n.dart';
import 'splash.dart';
import 'tayarak_api.dart';
import 'ui.dart';

/// A customer makes an account, or anybody sets a new password: email, then code, then the last details. A Rider makes
/// an account on one page, with no code (owner, 1 January 2027); staff call them within 24 hours.
/// (docs/production/RIDER_SIGN_UP.md, CUSTOMER_SIGN_UP.md). Pops with the phone (empty when it is not known here) when it is done.
class EmailAccountScreen extends StatefulWidget {
  const EmailAccountScreen({
    super.key,
    required this.api,
    required this.recovery,
    required this.rider,
    this.google,
  });
  final TayarakApi api;
  final bool recovery;

  /// A Rider also says where and with what they work, and waits for staff. A customer may order at once.
  final bool rider;

  /// What Google said before this screen opened: a new account goes straight to the last details, without a password;
  /// an address that Google does not run starts with a code.
  final GoogleAnswer? google;
  @override
  State<EmailAccountScreen> createState() => _EmailAccountScreenState();
}

class _EmailAccountScreenState extends State<EmailAccountScreen> {
  final form = GlobalKey<FormState>();
  final email = TextEditingController(),
      code = TextEditingController(),
      name = TextEditingController(),
      phone = TextEditingController(),
      password = TextEditingController();
  PhoneCode? sent;
  String? ticket, error, region, vehicle;
  List<({String id, String name, List<String> vehicles})> regions = const [];
  bool busy = false;
  final last = LastStep();
  GoogleNewAccount? google;

  /// The Google account that waits for a code, while the address is still the one it named.
  GoogleNeedsCode? waiting;
  bool get byGoogle =>
      waiting != null &&
      plainEmail(email.text).toLowerCase() == waiting!.email.toLowerCase();

  @override
  void initState() {
    super.initState();
    if (widget.google case final GoogleNeedsCode account) needsCode(account);
    if (widget.google case final GoogleNewAccount account) fromGoogle(account);
    if (joining) {
      WidgetsBinding.instance.addPostFrameCallback((_) async {
        final said = error;
        await run(loadRegions, check: false);
        if (mounted && said != null && error == null) {
          setState(() => error = said);
        }
      });
    }
  }

  /// The last step, with what Google said filled in.
  void fromGoogle(GoogleNewAccount account) {
    google = account;
    ticket = account.ticket;
    if (name.text.isEmpty) name.text = account.name ?? '';
  }

  void needsCode(GoogleNeedsCode account) {
    email.text = account.email;
    if (joining) {
      error = tr('إيميل جوجل ده مش بيفتح حساب لوحده. كمّل بياناتك هنا.');
      return;
    }
    waiting = account;
    // A code that went to another address is not for this one.
    sent = null;
    code.clear();
    error = tr('إيميل جوجل ده محتاج كود تأكيد. اطلب الكود وكمّل.');
  }

  /// A new Rider: the only one who is asked for an area and a vehicle.
  bool get joining => widget.rider && !widget.recovery;
  Timer? clock;

  /// The vehicles staff have set up in the chosen area.
  /// The commonest one first.
  List<String> get vehicles {
    final here =
        regions.where((row) => row.id == region).firstOrNull?.vehicles ??
        const <String>[];
    return [
      for (final v in _commonestFirst)
        if (here.contains(v)) v,
      for (final v in here)
        if (!_commonestFirst.contains(v)) v,
    ];
  }

  static const _commonestFirst = ['MOTORCYCLE', 'BICYCLE', 'TUKTUK', 'CAR'];

  void choose(String? id) {
    region = id;
    if (!vehicles.contains(vehicle)) {
      vehicle = vehicles.length == 1 ? vehicles.single : null;
    }
  }

  @override
  void dispose() {
    clock?.cancel();
    for (final field in [email, code, name, phone, password]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> run(Future<void> Function() action, {bool check = true}) async {
    if (busy || check && form.currentState?.validate() == false) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } on ApiException catch (e) {
      if (mounted) setState(() => error = e.message);
    } catch (_) {
      if (mounted) setState(() => error = tr('حصلت مشكلة. جرّب تاني.'));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  int get wait => sent == null
      ? 0
      : sent!.resendAt.difference(serviceNow()).inSeconds.clamp(0, 60);

  /// Null when Google's answer already moved the screen on.
  Future<PhoneCode?> googleCode() async {
    try {
      return await widget.api.sendGoogleCode(waiting!, rider: widget.rider);
    } on ApiException catch (e) {
      if (e.status != 401) rethrow;
    }
    // Google's token lives an hour, and the person may come back to this screen later: ask the phone for a new one.
    final answer = await widget.api.googleSignIn(
      await googleProof(widget.api),
      rider: widget.rider,
    );
    if (!mounted) return null;
    if (answer is! GoogleNeedsCode || answer.email != waiting!.email) {
      await answered(answer);
      return null;
    }
    waiting = answer;
    return widget.api.sendGoogleCode(answer, rider: widget.rider);
  }

  Future<void> sendCode() async {
    final value = byGoogle
        ? await googleCode()
        : await widget.api.sendEmailCode(
            email.text,
            recovery: widget.recovery,
            rider: widget.rider,
          );
    if (value == null || !mounted) return;
    setState(() {
      sent = value;
      code.clear();
    });
    clock?.cancel();
    clock = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted || wait == 0) timer.cancel();
      if (mounted) setState(() {});
    });
  }

  Future<void> confirm() async {
    if (byGoogle) {
      return answered(
        await widget.api.verifyGoogleCode(
          sent!,
          code.text,
          rider: widget.rider,
        ),
      );
    }
    final value = await widget.api.verifyEmailCode(sent!, code.text);
    if (!mounted) return;
    setState(() => ticket = value);
  }

  Future<void> answered(GoogleAnswer answer) async {
    if (!mounted) return;
    switch (answer) {
      case GoogleSignedIn():
        Navigator.pop(context, '');
      case GoogleNewAccount():
        setState(() => fromGoogle(answer));
        if (joining && regions.isEmpty) await loadRegions();
      case GoogleNeedsCode():
        setState(() => needsCode(answer));
    }
  }

  Future<void> loadRegions() async {
    final rows = await widget.api.riderRegions();
    if (!mounted) return;
    setState(() {
      regions = rows;
      if (rows.length == 1) choose(rows.single.id);
    });
  }

  Future<void> complete() async {
    if (joining && regions.isEmpty) await loadRegions();
    if (joining && region == null) {
      throw ApiException(400, tr('اختار المنطقة.'));
    }
    await finish();
  }

  /// Pops with the number the account signs in with, or '' when it is not known.
  Future<void> finish() async {
    var number = '';
    await last.run(
      () async => number = await save(),
      google == null ? () async => number = await signIn() : null,
    );
    if (mounted) Navigator.pop(context, number);
  }

  Future<String> save() async {
    if (widget.recovery) {
      return widget.api.recoverByEmail(
        ticket!,
        password.text,
        rider: widget.rider,
      );
    }
    final number = phoneNumber(phone.text)!;
    if (widget.rider) {
      final typed = plainEmail(email.text);
      await widget.api.riderSignUp(
        ticket,
        email: google != null || typed.isEmpty ? null : typed,
        name: name.text.trim(),
        phone: number,
        regionId: region!,
        vehicle: vehicle!,
        password: google == null ? password.text : null,
      );
    } else {
      await widget.api.customerSignUp(
        ticket!,
        name: name.text.trim(),
        phone: number,
        password: google == null ? password.text : null,
      );
    }
    return number;
  }

  Future<String> signIn() async {
    await widget.api.login(
      joining ? phoneNumber(phone.text)! : email.text,
      password.text,
      requiredRole: widget.rider ? 'RIDER' : 'CUSTOMER',
    );
    try {
      return (await widget.api.account()).phone;
    } on ApiException {
      return ''; // Signed in all the same.
    }
  }

  Widget action(String label, Future<void> Function() onPressed) =>
      FilledButton(
        onPressed: busy ? null : () => run(onPressed),
        child: Text(busy ? tr('ثواني…') : label),
      );
  static String? required(String? value) =>
      (value?.trim().isNotEmpty ?? false) ? null : tr('الخانة دي مطلوبة');

  /// A new Rider may leave it empty: nothing is sent there before staff call.
  Widget emailField() => TextFormField(
    key: const ValueKey('email'),
    controller: email,
    textDirection: TextDirection.ltr,
    keyboardType: TextInputType.emailAddress,
    textInputAction: joining ? TextInputAction.next : null,
    autocorrect: false,
    autofillHints: const [AutofillHints.email],
    onFieldSubmitted: joining ? null : (_) => run(sendCode),
    maxLength: 254,
    decoration:
        fieldName(
          joining ? tr('الإيميل (اختياري)') : tr('الإيميل'),
          above: joining,
          icon: Icons.mail_outline,
        ).copyWith(
          counterText: '',
          hintText: joining ? 'name@gmail.com' : null,
          hintTextDirection: TextDirection.ltr,
        ),
    autovalidateMode: recheck,
    validator: (value) =>
        joining && (value?.trim().isEmpty ?? true) ||
            RegExp(r'^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$')
                .hasMatch(value?.trim() ?? '')
        ? null
        : tr('اكتب إيميل زي name@gmail.com'),
  );

  /// A new Rider's one page (owner, 1 January 2027): Google first, because it saves the name, the email and the
  /// password; then only what staff need for the call.
  List<Widget> joinPage() {
    final area = [
      if (regions.isEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 14),
          child: OutlinedButton(
            onPressed: busy ? null : () => run(loadRegions, check: false),
            child: Text(busy ? tr('ثواني…') : tr('حمّل المناطق')),
          ),
        )
      else
        LabelAbove(
          tr('المنطقة'),
          child: TayarakSelect<String>(
            title: tr('المنطقة'),
            initialValue: region,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.place_outlined),
            ),
            options: [
              for (final row in regions) SelectOption(row.id, row.name),
            ],
            onChanged: busy ? null : (value) => setState(() => choose(value)),
            validator: required,
          ),
        ),
    ];
    return [
      if (google != null)
        Hint(
          '${tr('إيميلك اتأكد من جوجل')}\n\u2066${google!.email}\u2069',
          icon: Icons.check_circle_outline,
          tone: Tone.success,
        )
      else
        GoogleEntry(
          api: widget.api,
          rider: true,
          first: true,
          busy: busy,
          run: (action) => run(action, check: false),
          onAnswer: answered,
        ),
      LabelAbove(
        tr('اسمك بالكامل'),
        child: TextFormField(
          key: const ValueKey('name'),
          controller: name,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.name],
          maxLength: 80,
          decoration: fieldName(
            tr('اسمك بالكامل'),
            above: true,
            icon: Icons.person_outline,
          ).copyWith(counterText: ''),
          autovalidateMode: recheck,
          validator: required,
        ),
      ),
      LabelAbove(
        tr('رقم الموبايل'),
        note: tr('هنكلمك عليه'),
        child: PhoneField(phone, above: true),
      ),
      // The area says which vehicles there are, so it comes first where there is more than one.
      if (regions.length > 1) ...area,
      if (vehicles.isNotEmpty)
        LabelAbove(
          tr('هتوصّل بإيه؟'),
          child: VehicleTiles(
            key: ValueKey('vehicle-$region'),
            vehicles: vehicles,
            initialValue: vehicle,
            onChanged: busy ? null : (value) => vehicle = value,
            validator: required,
          ),
        ),
      if (regions.length <= 1) ...area,
      if (google == null) ...[
        LabelAbove(
          tr('كلمة المرور'),
          note: newPasswordMinimum >= 15
              ? tr('15 حرف أو أكتر')
              : tr('8 حروف أو أكتر'),
          child: PasswordField(
            password,
            fresh: true,
            above: true,
            onDone: () => run(complete),
          ),
        ),
        LabelAbove(
          tr('الإيميل'),
          note: tr('اختياري، لو نسيت كلمة المرور'),
          child: emailField(),
        ),
      ],
      const SizedBox(height: 18),
    ];
  }

  List<Widget> emailStep() => [
    StepHeading(
      tr('إيميلك'),
      message: widget.recovery && widget.rider
          ? tr(
              'هنبعت كود على الإيميل المسجل في حسابك. لو حسابك معلهوش إيميل، كلّم الإدارة.',
            )
          : widget.recovery
          ? tr(
              'هنبعت كود على الإيميل المسجل في حسابك. لو الإدارة هي اللي عملت حسابك، كلّمها تبعتلك كود تفعيل.',
            )
          : tr('هنبعت كود على إيميلك علشان نتأكد إنه بتاعك.'),
    ),
    emailField(),
    const SizedBox(height: 18),
    if (!widget.recovery)
      GoogleEntry(
        api: widget.api,
        rider: widget.rider,
        busy: busy,
        run: (action) => run(action, check: false),
        onAnswer: answered,
      ),
  ];

  List<Widget> codeStep() => [
    CodeStep(
      controller: code,
      // Recovery never says whether the address has an account here, so it does not promise a code either.
      sentTo: widget.recovery
          ? tr(
              'لو إيميلك عليه حساب في التطبيق ده، هيوصلك كود من 6 أرقام على {email}. لو مش لاقيه، بص في الرسايل غير المرغوبة (Spam).',
              {'email': '\u2066${plainEmail(email.text)}\u2069'},
            )
          : tr(
              'بعتنا كود من 6 أرقام على {email}. لو مش لاقيه، بص في الرسايل غير المرغوبة (Spam).',
              {'email': '\u2066${plainEmail(email.text)}\u2069'},
            ),
      change: tr('تغيير الإيميل'),
      onChange: busy
          ? null
          : () => setState(() {
              sent = null;
              error = null;
            }),
      wait: wait,
      onResend: busy ? null : () => run(sendCode, check: false),
      note: tr('الكود 6 أرقام.'),
      onDone: () => run(confirm),
    ),
    const SizedBox(height: 18),
  ];

  List<Widget> lastStep() => [
    Hint(
      google != null
          ? tr('إيميلك {email} اتأكد. كمّل بياناتك.', {
              'email': '\u2066${google!.email}\u2069',
            })
          : widget.recovery
          ? tr('إيميلك اتأكد. بعد الحفظ هتخرج من كل الأجهزة.')
          : tr('إيميلك اتأكد. كمّل بياناتك.'),
      icon: Icons.check_circle_outline,
      tone: Tone.success,
    ),
    StepHeading(
      widget.recovery
          ? tr('كلمة المرور الجديدة')
          : google != null
          ? tr('بياناتك')
          : tr('اسمك وكلمة المرور'),
    ),
    if (!widget.recovery) ...[
      TextFormField(
        key: const ValueKey('name'),
        controller: name,
        textInputAction: TextInputAction.next,
        autofillHints: const [AutofillHints.name],
        maxLength: 80,
        decoration: InputDecoration(
          labelText: tr('اسمك'),
          counterText: '',
          prefixIcon: const Icon(Icons.person_outline),
        ),
        autovalidateMode: recheck,
        validator: required,
      ),
      const SizedBox(height: 12),
      PhoneField(phone),
      Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(
          google != null
              ? tr('المندوب هيكلمك على الرقم ده. الدخول بزرار جوجل.')
              : tr('هتسجّل دخولك بالرقم ده، فراجعه كويس.'),
          style: const TextStyle(fontSize: 12.5, color: tayarakMuted),
        ),
      ),
      const SizedBox(height: 12),
    ],
    if (google == null)
      PasswordField(
        password,
        label: tr('كلمة المرور الجديدة'),
        fresh: true,
        onDone: () => run(complete),
      ),
    const SizedBox(height: 18),
  ];

  int get step => ticket != null
      ? 3
      : sent != null
      ? 2
      : 1;

  @override
  Widget build(BuildContext context) => joining ? _join(context) : _steps();

  Widget _join(BuildContext context) {
    final side =
        20 +
        ((MediaQuery.sizeOf(context).width - 520) / 2).clamp(
          0.0,
          double.infinity,
        );
    return Scaffold(
      bottomNavigationBar: BottomBar(
        problem: error,
        note: tr('بإنشاء الحساب بتوافق على الشروط وسياسة الخصوصية.'),
        child: action(tr('إنشاء الحساب'), complete),
      ),
      body: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            BrandHeader(
              colors: SplashColors.rider,
              bend: 20,
              child: Padding(
                padding: EdgeInsets.fromLTRB(side - 4, 10, side, 10),
                child: Row(
                  children: [
                    DiscButton(
                      icon: Icons.arrow_back,
                      tooltip: MaterialLocalizations.of(context)
                          .backButtonTooltip,
                      onPressed: () => Navigator.maybePop(context),
                      fill: Colors.white12,
                      color: Colors.white,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Semantics(
                            header: true,
                            child: Text(
                              tr('سجّل كمندوب'),
                              style: const TextStyle(
                                fontSize: 22,
                                height: 1.35,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ),
                          Text(
                            tr('هنتواصل معاك خلال 24 ساعة'),
                            style: TextStyle(
                              color: SplashColors.rider.arc,
                              fontSize: 14.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    const TayarakMark(colors: SplashColors.rider, height: 48),
                  ],
                ),
              ),
            ),
            Padding(
              padding: EdgeInsets.fromLTRB(side, 12, side, 0),
              child: Form(
                key: form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: joinPage(),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _steps() => Scaffold(
    appBar: tayarakBar(
      context,
      title: widget.recovery ? tr('نسيت كلمة المرور') : tr('حساب جديد'),
    ),
    bottomNavigationBar: switch (step) {
      1 => BottomBar(
        problem: error,
        child: action(tr('إرسال الكود'), sendCode),
      ),
      2 => BottomBar(problem: error, child: action(tr('تأكيد الكود'), confirm)),
      _ => BottomBar(
        problem: error,
        note: widget.recovery
            ? null
            : tr('بإنشاء الحساب بتوافق على الشروط وسياسة الخصوصية.'),
        child: action(
          widget.recovery ? tr('حفظ كلمة المرور') : tr('إنشاء الحساب'),
          complete,
        ),
      ),
    },
    body: PageBody(
      children: [
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (google == null) AccountSteps(step: step),
              ...switch (step) {
                1 => emailStep(),
                2 => codeStep(),
                _ => lastStep(),
              },
            ],
          ),
        ),
      ],
    ),
  );
}

/// The vehicles to choose from, as large tiles in one row: a picture and a name, for a thumb in the street. Two in a
/// row where the letters are large.
class VehicleTiles extends FormField<String> {
  VehicleTiles({
    super.key,
    required List<String> vehicles,
    super.initialValue,
    required ValueChanged<String>? onChanged,
    super.validator,
  }) : super(
         autovalidateMode: recheck,
         builder: (field) => Column(
           crossAxisAlignment: CrossAxisAlignment.stretch,
           children: [
             LayoutBuilder(
               builder: (context, room) {
                 final large =
                     MediaQuery.textScalerOf(context).scale(10) > 13 ||
                     room.maxWidth < 300;
                 final across = large ? 2 : vehicles.length.clamp(2, 4);
                 final width = (room.maxWidth - 8 * (across - 1)) / across;
                 return Wrap(
                   spacing: 8,
                   runSpacing: 8,
                   children: [
                     for (final v in vehicles)
                       SizedBox(
                         width: width.floorToDouble(),
                         child: _VehicleTile(
                           vehicle: v,
                           chosen: v == field.value,
                           wrong: field.hasError,
                           onTap: onChanged == null
                               ? null
                               : () {
                                   field.didChange(v);
                                   onChanged(v);
                                 },
                         ),
                       ),
                   ],
                 );
               },
             ),
             if (field.errorText case final String problem)
               Padding(
                 padding: const EdgeInsetsDirectional.only(start: 16, top: 6),
                 child: Semantics(
                   liveRegion: true,
                   child: Text(
                     problem,
                     style: const TextStyle(color: errorInk, fontSize: 12),
                   ),
                 ),
               ),
           ],
         ),
       );
}

class _VehicleTile extends StatelessWidget {
  const _VehicleTile({
    required this.vehicle,
    required this.chosen,
    required this.wrong,
    required this.onTap,
  });
  final String vehicle;
  final bool chosen, wrong;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final ink = chosen ? tayarakDeepRed : tayarakInk;
    return Semantics(
      button: true,
      selected: chosen,
      inMutuallyExclusiveGroup: true,
      child: Material(
        color: chosen ? tayarakRedSoft : tayarakSurface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(
            color: chosen
                ? tayarakRed
                : wrong
                ? errorInk
                : tayarakField,
            width: chosen ? 2 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 76),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(vehicleIcons[vehicle], size: 28, color: ink),
                const SizedBox(height: 4),
                Text(
                  liveVehicles[vehicle] ?? vehicle,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: ink,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
