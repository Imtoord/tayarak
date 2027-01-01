/// Sign-in, sign-up, recovery, activation and the person's own account,
/// shared by the customer and Rider apps.
library;

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:tayarak_api/email_account_screen.dart';
import 'package:tayarak_api/google_account.dart';
import 'package:tayarak_api/keep_fresh.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_api/l10n.dart';

String? _checkPhone(String? value) =>
    phoneNumber(value ?? '') == null ? tr('اكتب رقم زي 01012345678') : null;

/// The shortest password a person may choose in this app: 15, or 8 in the
/// customer and Rider apps (owner decision D10). The server checks it again
/// by role.
int newPasswordMinimum = 15;

/// Signing in only checks the shortest length any account may have.
String? _checkPassword(String? value) =>
    (value?.length ?? 0) >= 8 ? null : tr('كلمة المرور 8 حروف على الأقل');
String? _checkNewPassword(String? value) =>
    // Pasted along with the password and shown as one more dot, then never typed again.
    value != null && value != value.trim()
    ? passwordSpaceMessage
    : (value?.length ?? 0) >= newPasswordMinimum
    ? null
    : newPasswordMinimum >= 15
    ? tr('كلمة المرور لازم تكون 15 حرف على الأقل')
    : tr('كلمة المرور 8 حروف على الأقل');
String? _checkText(String? value) =>
    (value?.trim().isNotEmpty ?? false) ? null : tr('الخانة دي مطلوبة');

/// A field's name written over it, where it stays while the person types, with a quiet [note] or a [link] at the other
/// end of the line. The field itself says the name to a screen reader ([fieldName]).
class LabelAbove extends StatelessWidget {
  const LabelAbove(
    this.label, {
    super.key,
    required this.child,
    this.note,
    this.link,
  });
  final String label;
  final String? note;
  final Widget? link, child;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Padding(
        padding: link == null
            ? const EdgeInsets.only(top: 14, bottom: 5)
            : EdgeInsets.zero,
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          children: [
            ExcludeSemantics(
              child: Text(
                label,
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            if (note != null)
              Text(
                note!,
                style: const TextStyle(color: tayarakMuted, fontSize: 13),
              ),
            ?link,
          ],
        ),
      ),
      ?child,
    ],
  );
}

/// [name] on the field, or only spoken where [LabelAbove] already shows it.
InputDecoration fieldName(
  String name, {
  required bool above,
  required IconData icon,
}) => above
    ? InputDecoration(
        label: Semantics(label: name, child: const SizedBox.shrink()),
        // The example shows from the start: nothing else is written in the field.
        floatingLabelBehavior: FloatingLabelBehavior.always,
        prefixIcon: Icon(icon),
      )
    : InputDecoration(labelText: name, prefixIcon: Icon(icon));

class PhoneField extends StatelessWidget {
  const PhoneField(
    this.controller, {
    super.key,
    this.label,
    this.above = false,
  });
  final TextEditingController controller;
  final String? label;

  /// Its name is over it ([LabelAbove]).
  final bool above;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    textDirection: TextDirection.ltr,
    keyboardType: TextInputType.phone,
    textInputAction: TextInputAction.next,
    autofillHints: const [AutofillHints.telephoneNumber],
    decoration:
        fieldName(
          label ?? tr('رقم الموبايل'),
          above: above,
          icon: Icons.smartphone_outlined,
        ).copyWith(
          hintText: above ? '01012345678' : '01…',
          hintTextDirection: TextDirection.ltr,
        ),
    autovalidateMode: recheck,
    validator: _checkPhone,
  );
}

class EmailField extends StatelessWidget {
  const EmailField(this.controller, {super.key, this.above = false});
  final TextEditingController controller;

  /// Its name is over it ([LabelAbove]).
  final bool above;
  @override
  Widget build(BuildContext context) => TextFormField(
    key: const ValueKey('sign-in-email'),
    controller: controller,
    textDirection: TextDirection.ltr,
    keyboardType: TextInputType.emailAddress,
    textInputAction: TextInputAction.next,
    autocorrect: false,
    autofillHints: const [AutofillHints.email],
    decoration: fieldName(
      tr('الإيميل'),
      above: above,
      icon: Icons.mail_outline,
    ).copyWith(hintText: above ? 'name@gmail.com' : null),
    autovalidateMode: recheck,
    validator: (value) =>
        RegExp(r'^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$')
            .hasMatch(value?.trim() ?? '')
        ? null
        : tr('اكتب إيميل زي name@gmail.com'),
  );
}

class PasswordField extends StatefulWidget {
  const PasswordField(
    this.controller, {
    super.key,
    this.label,
    this.fresh = false,
    this.above = false,
    this.onDone,
  });

  /// Its name is over it ([LabelAbove]), and the page says there how long a new one has to be.
  final bool above;
  final TextEditingController controller;
  final String? label;

  /// A password being chosen now, rather than one typed to sign in.
  final bool fresh;

  /// The keyboard's «تم», where the password is the last thing asked for.
  final VoidCallback? onDone;
  @override
  State<PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<PasswordField> {
  bool hidden = true;
  @override
  Widget build(BuildContext context) => TextFormField(
    controller: widget.controller,
    obscureText: hidden,
    autocorrect: false,
    enableSuggestions: false,
    autofillHints: [
      widget.fresh ? AutofillHints.newPassword : AutofillHints.password,
    ],
    decoration:
        fieldName(
          widget.label ?? tr('كلمة المرور'),
          above: widget.above,
          icon: Icons.lock_outline,
        ).copyWith(
          helperText: widget.fresh && !widget.above
              ? newPasswordMinimum >= 15
                    ? tr('15 حرف أو أكتر. جملة من كام كلمة أسهل في الحفظ.')
                    : tr('8 حروف أو أكتر، وبلاش أرقام ورا بعض زي 12345678.')
              : null,
          helperMaxLines: 3,
          suffixIcon: IconButton(
            tooltip: hidden ? tr('إظهار كلمة المرور') : tr('إخفاء كلمة المرور'),
            onPressed: () => setState(() => hidden = !hidden),
            icon: Icon(
              hidden
                  ? Icons.visibility_outlined
                  : Icons.visibility_off_outlined,
            ),
          ),
        ),
    autovalidateMode: recheck,
    validator: widget.fresh ? _checkNewPassword : _checkPassword,
    onFieldSubmitted: (_) => widget.onDone?.call(),
  );
}

/// Runs one step at a time and shows its problem above the button.
mixin _Step<T extends StatefulWidget> on State<T> {
  final form = GlobalKey<FormState>();
  bool busy = false;
  String? error;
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

  Widget action(String label, Future<void> Function() onPressed) =>
      FilledButton(
        onPressed: busy ? null : () => run(onPressed),
        child: Text(busy ? tr('ثواني…') : label),
      );

  /// The step's one button, held at the foot of the screen, with the step's problem over it.
  Widget foot(String label, Future<void> Function() onPressed) =>
      BottomBar(problem: error, child: action(label, onPressed));
}

/// «الخطوة 2 من 3» with its three bars, at the top of a sign-up or recovery step.
class AccountSteps extends StatelessWidget {
  const AccountSteps({super.key, required this.step, this.total = 3});

  /// From 1.
  final int step, total;
  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ExcludeSemantics(
          child: ProgressBars(total: total, done: step),
        ),
        const SizedBox(height: 6),
        Text(
          tr('الخطوة {step} من {total}', {'step': step, 'total': total}),
          style: const TextStyle(color: tayarakMuted, fontSize: 12.5),
        ),
        const SizedBox(height: 6),
      ],
    ),
  );
}

/// The code step both account flows share: where it went, the six boxes, how long it lasts, and a new code when
/// the wait is over.
class CodeStep extends StatelessWidget {
  const CodeStep({
    super.key,
    required this.controller,
    required this.sentTo,
    required this.change,
    required this.onChange,
    required this.wait,
    required this.onResend,
    this.note,
    this.onDone,
  });
  final TextEditingController controller;

  /// The sentence that says where the code went.
  final String sentTo;

  /// «تغيير الرقم» or «تغيير الإيميل».
  final String change;
  final VoidCallback? onChange, onResend;

  /// Seconds until a new code may be asked for; null where a new code is not offered.
  final int? wait;
  final String? note;

  /// The keyboard's «تم».
  final VoidCallback? onDone;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      StepHeading(tr('اكتب الكود'), message: sentTo),
      const SizedBox(height: 6),
      CodeBoxes(
        fieldKey: const ValueKey('code'),
        controller: controller,
        onDone: onDone,
        validator: (value) => RegExp(r'^\d{6}$').hasMatch(value ?? '')
            ? null
            : tr('الكود 6 أرقام'),
      ),
      const SizedBox(height: 12),
      Text(
        note ?? tr('الكود 6 أرقام وصالح 10 دقايق.'),
        textAlign: TextAlign.center,
        style: const TextStyle(color: tayarakMuted, fontSize: 13),
      ),
      Wrap(
        alignment: WrapAlignment.center,
        children: [
          if (wait != null)
            TextButton(
              onPressed: wait! > 0 ? null : onResend,
              child: Text(
                wait! > 0
                    ? tr('كود جديد بعد {time}', {'time': secondsText(wait!)})
                    : tr('ابعت كود جديد'),
              ),
            ),
          TextButton(onPressed: onChange, child: Text(change)),
        ],
      ),
    ],
  );
}

/// Opens the app for a person who is still signed in from an earlier run ([TayarakApi.sessionWaiting],
/// docs/ACCOUNTS.md). While the service cannot be reached it says so instead of showing the sign-in form, and tries
/// again on its button, when the app comes back to the front and twice a minute. [onDone] runs once the service
/// answered: signed in, or not any more.
class SessionStart extends StatefulWidget {
  const SessionStart({
    super.key,
    required this.api,
    required this.role,
    required this.onDone,
  });
  final TayarakApi api;
  final String role;
  final ValueChanged<Identity?> onDone;
  @override
  State<SessionStart> createState() => _SessionStartState();
}

class _SessionStartState extends State<SessionStart> {
  late final KeepFresh fresh;

  /// The first try, or one the person asked for; the others are quiet.
  bool busy = true, asking = false;
  @override
  void initState() {
    super.initState();
    fresh = KeepFresh(this, ask, every: const Duration(seconds: 30));
    ask();
  }

  @override
  void dispose() {
    fresh.dispose();
    super.dispose();
  }

  Future<void> ask() async {
    if (asking) return;
    asking = true;
    final me = await widget.api.restore(requiredRole: widget.role);
    asking = false;
    if (!mounted) return;
    if (!widget.api.sessionWaiting) return widget.onDone(me);
    setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) => Center(
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 560),
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (busy)
            const LoadingState()
          else
            ErrorState(
              // Also when the internet works and the service has trouble.
              title: tr('مفيش اتصال بالخدمة'),
              message: tr('انت لسه داخل بحسابك. اتأكد من النت وجرّب تاني.'),
              onRetry: () {
                setState(() => busy = true);
                ask();
              },
            ),
        ],
      ),
    ),
  );
}

class SignInCard extends StatefulWidget {
  const SignInCard({
    super.key,
    required this.api,
    required this.role,
    required this.onSignedIn,
    this.page,
  });
  final TayarakApi api;

  /// The Rider app lays the page out itself: the form, and the line for somebody who has no account yet.
  final Widget Function(Widget form, Widget join)? page;

  /// Both sign up and recover by email code (a Rider then waits for staff); a customer may also activate an account staff
  /// made. There is no SMS (owner, 18 December 2026): codes for a phone account go to the email on that account.
  ///
  final String role;
  final Future<void> Function() onSignedIn;
  @override
  State<SignInCard> createState() => _SignInCardState();
}

class _SignInCardState extends State<SignInCard> with _Step {
  final phone = TextEditingController(), password = TextEditingController();
  final email = TextEditingController();

  /// The email instead of the number: a code proved it, while nobody ever checked the number typed at sign-up.
  bool byEmail = false;
  bool get inApp => const ['RIDER', 'CUSTOMER'].contains(widget.role);
  @override
  void dispose() {
    phone.dispose();
    password.dispose();
    email.dispose();
    super.dispose();
  }

  Future<void> open(AccountTask task) => follow(
    (_) => AccountTaskScreen(api: widget.api, task: task, role: widget.role),
  );

  Future<void> openEmail({required bool recovery}) => follow(
    (_) => EmailAccountScreen(
      api: widget.api,
      recovery: recovery,
      rider: widget.role == 'RIDER',
    ),
    recovered: recovery,
  );

  Future<void> google(GoogleAnswer answer) async {
    if (answer is GoogleSignedIn) return widget.onSignedIn();
    // Not awaited: the button is free again when the person comes back.
    unawaited(
      follow(
        (_) => EmailAccountScreen(
          api: widget.api,
          recovery: false,
          rider: widget.role == 'RIDER',
          google: answer,
        ),
      ),
    );
  }

  Future<void> follow(WidgetBuilder screen, {bool recovered = false}) async {
    final done = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: screen),
    );
    if (!mounted || done == null) return;
    if (widget.api.authenticated) {
      // The number is said once: nobody ever checked it, and it is what the next sign-in asks for.
      if (recovered && done.isNotEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            duration: const Duration(seconds: 8),
            content: Text(
              tr('كلمة المرور اتغيرت. رقم الدخول بتاعك {phone}', {
                'phone': '\u2066${shownPhone(done)}\u2069',
              }),
            ),
          ),
        );
      }
      return widget.onSignedIn();
    }
    if (done.isNotEmpty) {
      phone.text = shownPhone(done);
      setState(() => byEmail = false);
    }
    password.clear();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('تمام. سجّل دخولك بكلمة المرور الجديدة.'))),
    );
  }

  Future<void> signIn() async {
    try {
      await widget.api.login(
        byEmail ? email.text : phoneNumber(phone.text)!,
        password.text,
        requiredRole: widget.role,
      );
    } on ApiException catch (e) {
      if (!inApp || e.message != tr('رقم الموبايل أو كلمة المرور غلط.')) {
        rethrow;
      }
      throw ApiException(
        e.status,
        tr(
          'رقم الموبايل أو كلمة المرور غلط. لو مش متأكد من الرقم اللي على حسابك، اختار «الدخول بالإيميل».',
        ),
      );
    }
    password.clear();
    phone.clear();
    email.clear();
    await widget.onSignedIn();
  }

  // Its own sheet of material: the fields work wherever the app puts the form, as they did inside the old card.
  @override
  Widget build(BuildContext context) {
    if (widget.role != 'RIDER') {
      return Material(type: MaterialType.transparency, child: _form());
    }
    final form = Material(type: MaterialType.transparency, child: _riderForm());
    return widget.page?.call(form, _join()) ??
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [form, _join()],
        );
  }

  /// The Rider's page (owner, 1 January 2027): names over the fields, one red button, then Google.
  Widget _riderForm() {
    Widget link(
      String words,
      VoidCallback onPressed, {
      Key? key,
      String? say,
    }) => TextButton(
      key: key,
      style: TextButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 4),
      ),
      onPressed: busy ? null : onPressed,
      child: Text(words, semanticsLabel: say),
    );
    return AutofillGroup(
      child: Form(
        key: form,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            LabelAbove(
              byEmail ? tr('الإيميل') : tr('رقم الموبايل'),
              link: link(
                byEmail ? tr('الدخول برقم الموبايل') : tr('الدخول بالإيميل'),
                () => setState(() {
                  byEmail = !byEmail;
                  error = null;
                }),
                key: const ValueKey('sign-in-by'),
              ),
              child: byEmail
                  ? EmailField(email, above: true)
                  : PhoneField(phone, above: true),
            ),
            const SizedBox(height: 4),
            LabelAbove(
              tr('كلمة المرور'),
              link: link(
                tr('نسيتها؟'),
                () => openEmail(recovery: true),
                say: tr('نسيت كلمة المرور'),
              ),
              child: PasswordField(
                password,
                above: true,
                onDone: () => run(signIn),
              ),
            ),
            if (error != null) Notice(error!),
            const SizedBox(height: 18),
            action(tr('تسجيل الدخول'), signIn),
            GoogleEntry(
              api: widget.api,
              rider: true,
              busy: busy,
              run: (action) => run(action, check: false),
              onAnswer: google,
            ),
          ],
        ),
      ),
    );
  }

  Widget _join() => Material(
    type: MaterialType.transparency,
    child: InkWell(
      key: const ValueKey('join'),
      onTap: busy ? null : () => openEmail(recovery: false),
      child: Semantics(
        button: true,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
          child: Wrap(
            alignment: WrapAlignment.center,
            spacing: 6,
            children: [
              Text(tr('لسه مش معانا؟'), style: const TextStyle(fontSize: 15.5)),
              Text(
                tr('سجّل كمندوب'),
                style: const TextStyle(
                  color: tayarakDeepRed,
                  fontSize: 15.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget _form() => AutofillGroup(
    child: Form(
      key: form,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 6),
          if (byEmail) EmailField(email) else PhoneField(phone),
          const SizedBox(height: 12),
          PasswordField(password, onDone: () => run(signIn)),
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            children: [
              TextButton(
                onPressed: busy
                    ? null
                    : () => inApp
                          ? openEmail(recovery: true)
                          : open(AccountTask.recover),
                child: Text(tr('نسيت كلمة المرور')),
              ),
              if (inApp)
                TextButton(
                  key: const ValueKey('sign-in-by'),
                  style: TextButton.styleFrom(foregroundColor: tayarakMuted),
                  onPressed: busy
                      ? null
                      : () => setState(() {
                          byEmail = !byEmail;
                          error = null;
                        }),
                  child: Text(
                    byEmail
                        ? tr('الدخول برقم الموبايل')
                        : tr('الدخول بالإيميل'),
                  ),
                ),
            ],
          ),
          if (error != null) Notice(error!),
          const SizedBox(height: 4),
          action(tr('تسجيل الدخول'), signIn),
          if (inApp)
            GoogleEntry(
              api: widget.api,
              rider: false,
              busy: busy,
              run: (action) => run(action, check: false),
              onAnswer: google,
            ),
          const SizedBox(height: 10),
          if (widget.role == 'CUSTOMER')
            OutlinedButton(
              onPressed: busy ? null : () => openEmail(recovery: false),
              child: Text(tr('حساب جديد')),
            ),
          // Customers only, when support made the account for them (roadmap F5b). Not in the Rider app (1 January 2027):
          // a Rider signs up alone, and one that staff made opens the code on the portal, where the invitation sends them.
          if (widget.role == 'CUSTOMER') ...[
            const SizedBox(height: 4),
            Center(
              child: TextButton(
                style: TextButton.styleFrom(foregroundColor: tayarakMuted),
                onPressed: busy ? null : () => open(AccountTask.activate),
                child: Text(tr('معايا كود تفعيل')),
              ),
            ),
          ],
        ],
      ),
    ),
  );
}

enum AccountTask {
  recover,
  activate;

  String get title => switch (this) {
    recover => tr('نسيت كلمة المرور'),
    activate => tr('تفعيل الحساب'),
  };
  String get intro => switch (this) {
    recover => tr('اكتب رقمك، وهنبعت كود على الإيميل اللي على حسابك.'),
    activate => tr('اكتب الكود اللي أخدته من الإدارة.'),
  };
}

/// Phone, then code, then the last details. Pops with the phone when it is done.
class AccountTaskScreen extends StatefulWidget {
  const AccountTaskScreen({
    super.key,
    required this.api,
    required this.task,
    this.role = 'CUSTOMER',
  });
  final TayarakApi api;
  final AccountTask task;

  /// The app it is in, which says whose account is opened.
  final String role;
  @override
  State<AccountTaskScreen> createState() => _AccountTaskScreenState();
}

class _AccountTaskScreenState extends State<AccountTaskScreen> with _Step {
  final phone = TextEditingController(),
      code = TextEditingController(),
      name = TextEditingController(),
      password = TextEditingController();
  PhoneCode? sent;
  String? ticket;
  Timer? clock;
  @override
  void dispose() {
    clock?.cancel();
    for (final field in [phone, code, name, password]) {
      field.dispose();
    }
    super.dispose();
  }

  int get wait => sent == null
      ? 0
      : sent!.resendAt.difference(serviceNow()).inSeconds.clamp(0, 60);
  Future<void> sendCode() async {
    final value = await widget.api.sendPhoneCode(
      CodePurpose.recovery,
      phoneNumber(phone.text)!,
    );
    if (!mounted) return;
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

  final last = LastStep();
  Future<void> activateNow() => finish(
    () => widget.api.activateAccount(
      phoneNumber(phone.text)!,
      code.text.trim(),
      password.text,
    ),
  );
  Future<void> finish(Future<void> Function() save) async {
    final number = phoneNumber(phone.text)!;
    await last.run(
      save,
      () => widget.api.login(number, password.text, requiredRole: widget.role),
    );
    if (mounted) Navigator.pop(context, number);
  }

  int get step => ticket != null
      ? 2
      : sent != null
      ? 1
      : 0;
  @override
  Widget build(BuildContext context) {
    final activating = widget.task == AccountTask.activate;
    return Scaffold(
      appBar: tayarakBar(context, title: widget.task.title),
      bottomNavigationBar: activating
          ? foot(tr('تفعيل الحساب'), activateNow)
          : switch (step) {
              0 => foot(tr('إرسال الكود'), sendCode),
              1 => foot(tr('تأكيد الكود'), () async {
                final value = await widget.api.verifyPhoneCode(
                  sent!,
                  code.text,
                );
                if (mounted) setState(() => ticket = value);
              }),
              _ => foot(
                tr('حفظ كلمة المرور'),
                () => finish(
                  () => widget.api.recoverPassword(ticket!, password.text),
                ),
              ),
            },
      body: PageBody(
        children: [
          Form(
            key: form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: activating
                  ? activation()
                  : [
                      AccountSteps(step: step + 1),
                      ...switch (step) {
                        0 => phoneStep(),
                        1 => codeStep(),
                        _ => lastStep(),
                      },
                    ],
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> activation() => [
    StepHeading(tr('كود التفعيل'), message: widget.task.intro),
    PhoneField(phone),
    const SizedBox(height: 12),
    TextFormField(
      controller: code,
      textDirection: TextDirection.ltr,
      textCapitalization: TextCapitalization.characters,
      autocorrect: false,
      inputFormatters: [latinDigits],
      maxLength: 20,
      decoration: InputDecoration(
        labelText: tr('كود التفعيل'),
        counterText: '',
        prefixIcon: const Icon(Icons.pin_outlined),
      ),
      autovalidateMode: recheck,
      validator: _checkText,
    ),
    const SizedBox(height: 12),
    PasswordField(
      password,
      label: tr('كلمة المرور الجديدة'),
      fresh: true,
      onDone: () => run(activateNow),
    ),
    const SizedBox(height: 18),
  ];
  List<Widget> phoneStep() => [
    StepHeading(tr('رقم موبايلك'), message: widget.task.intro),
    PhoneField(phone),
    const SizedBox(height: 18),
  ];
  List<Widget> codeStep() => [
    CodeStep(
      controller: code,
      // No SMS (owner, 18 December 2026): the code goes to the email on the account, if it has one.
      sentTo: tr('لو الرقم عليه حساب وعليه إيميل، الكود وصل على الإيميل.'),
      change: tr('تغيير الرقم'),
      onChange: busy
          ? null
          : () => setState(() {
              sent = null;
              error = null;
            }),
      wait: wait,
      onResend: busy ? null : () => run(sendCode, check: false),
    ),
    const SizedBox(height: 18),
  ];
  List<Widget> lastStep() => [
    Hint(
      tr('الكود صح. بعد الحفظ هتخرج من كل الأجهزة.'),
      icon: Icons.check_circle_outline,
      tone: Tone.success,
    ),
    StepHeading(tr('كلمة المرور الجديدة')),
    PasswordField(password, label: tr('كلمة المرور الجديدة'), fresh: true),
    const SizedBox(height: 18),
  ];
}

/// The person's own name, phone, password and open devices.
class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> with _Step {
  AccountView? view;
  late final revision = widget.api.sessionRevision;
  bool get current =>
      widget.api.authenticated && widget.api.sessionRevision == revision;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => run(() async {
    final value = await widget.api.account();
    if (mounted && current) setState(() => view = value);
  }, check: false);
  Future<void> edit(_Edit edit) async {
    final message = await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => _EditScreen(api: widget.api, edit: edit, view: view!),
      ),
    );
    if (!mounted) return;
    if (message != null) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
    }
    // Also without a message: a change whose answer was lost may have been saved.
    await load();
  }

  /// «تغيير» at the end of a row; a screen reader hears the whole action.
  Widget change(String action) => Semantics(
    label: action,
    excludeSemantics: true,
    child: Text(
      tr('تغيير'),
      style: const TextStyle(
        color: tayarakDeepRed,
        fontSize: 13.5,
        fontWeight: FontWeight.w800,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(context, title: tr('بيانات حسابي')),
    body: PageBody(
      onRefresh: load,
      children: [
        if (busy) LinearProgressIndicator(semanticsLabel: tr('جاري التحديث')),
        if (error != null)
          Notice(
            error!,
            action: OutlinedButton(
              onPressed: load,
              child: Text(tr('إعادة المحاولة')),
            ),
          ),
        if (view != null && current) ...[
          LinkTile(
            key: const ValueKey('account-name'),
            icon: Icons.badge_outlined,
            title: tr('الاسم'),
            subtitle: view!.name,
            trailing: change(tr('تغيير الاسم')),
            onTap: busy ? null : () => edit(_Edit.name),
          ),
          LinkTile(
            key: const ValueKey('account-phone'),
            icon: Icons.smartphone_outlined,
            title: tr('رقم الموبايل'),
            subtitle: '\u2066${shownPhone(view!.phone)}\u2069',
            trailing: change(tr('تغيير رقم الموبايل')),
            onTap: busy ? null : () => edit(_Edit.phone),
          ),
          LinkTile(
            key: const ValueKey('account-password'),
            icon: Icons.lock_outline,
            title: tr('كلمة المرور'),
            trailing: change(
              view!.hasPassword
                  ? tr('تغيير كلمة المرور')
                  : tr('اعمل كلمة مرور'),
            ),
            onTap: busy ? null : () => edit(_Edit.password),
          ),
          if (view!.sessions > 1) ...[
            const Band(),
            LinkTile(
              key: const ValueKey('account-sessions'),
              icon: Icons.devices_outlined,
              title: tr('حسابك مفتوح على {count} أجهزة', {
                'count': view!.sessions,
              }),
              subtitle: tr('خروج من الأجهزة التانية'),
              onTap: busy
                  ? null
                  : () async {
                      await run(() async {
                        await widget.api.endOtherSessions();
                        view = await widget.api.account();
                      }, check: false);
                    },
            ),
          ],
          const Band(),
          Hint(tr('بعد تغيير كلمة المرور، الأجهزة التانية بتخرج من حسابك.')),
          if (const ['CUSTOMER', 'RIDER'].contains(view!.role))
            LinkTile(
              key: const ValueKey('account-delete'),
              icon: Icons.delete_outline,
              title: tr('امسح حسابي'),
              subtitle: tr('اسمك ورقمك وعناوينك بيتمسحوا'),
              danger: true,
              onTap: busy ? null : () => deleteAccount(context),
            ),
        ],
      ],
    ),
  );
}

extension on _AccountScreenState {
  Future<void> deleteAccount(BuildContext context) async {
    final google = !view!.hasPassword;
    final secret = await showDialog<String>(
      context: context,
      builder: (_) => _DeleteDialog(google: google),
    );
    if (secret == null || !context.mounted) return;
    await run(() async {
      await (google
          ? widget.api.deleteAccount(
              null,
              googleToken: await googleProof(widget.api),
            )
          : widget.api.deleteAccount(secret));
      if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    }, check: false);
  }
}

/// Pops with the password, or with an empty text where Google confirms the person instead. Its words and its field
/// scroll over the buttons, so the field can be reached with the keyboard open and with large text.
class _DeleteDialog extends StatefulWidget {
  const _DeleteDialog({required this.google});
  final bool google;
  @override
  State<_DeleteDialog> createState() => _DeleteDialogState();
}

class _DeleteDialogState extends State<_DeleteDialog> {
  final password = TextEditingController(), field = GlobalKey();
  bool missing = false;
  @override
  void dispose() {
    password.dispose();
    super.dispose();
  }

  void delete() {
    if (widget.google || password.text.isNotEmpty) {
      return Navigator.pop(context, password.text);
    }
    setState(() => missing = true);
    // The words are under the field, which may be scrolled away.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = field.currentContext;
      if (at != null) Scrollable.ensureVisible(at, alignment: 1);
    });
  }

  // The room of the keyboard is taken at once here. AlertDialog moves out of its way over a moment, and the field was
  // brought into view for the room it had before.
  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: MediaQuery.removeViewInsets(
      context: context,
      removeBottom: true,
      child: _dialog(context),
    ),
  );

  Widget _dialog(BuildContext context) => AlertDialog(
    scrollable: true,
    title: Text(tr('تمسح حسابك؟')),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          tr(
            'اسمك ورقمك وعناوينك وسلتك هيتمسحوا ومش هتقدر تدخل تاني. الطلبات القديمة وحساباتها المالية بتفضل من غير اسمك علشان القانون والمحاسبة.',
          ),
        ),
        const SizedBox(height: 10),
        if (widget.google)
          Text(
            tr('هتأكد بحساب جوجل قبل المسح.'),
            style: const TextStyle(color: tayarakMuted),
          )
        else
          TextField(
            key: field,
            controller: password,
            obscureText: true,
            onChanged: (_) {
              if (missing) setState(() => missing = false);
            },
            decoration: InputDecoration(
              labelText: tr('كلمة المرور'),
              errorText: missing ? tr('اكتب كلمة المرور الأول.') : null,
              prefixIcon: const Icon(Icons.lock_outline),
            ),
          ),
      ],
    ),
    actionsAlignment: MainAxisAlignment.spaceBetween,
    actions: [
      FilledButton.tonal(
        onPressed: () => Navigator.pop(context),
        child: Text(tr('رجوع')),
      ),
      FilledButton(onPressed: delete, child: Text(tr('امسح الحساب نهائي'))),
    ],
  );
}

enum _Edit { name, phone, password }

class _EditScreen extends StatefulWidget {
  const _EditScreen({
    required this.api,
    required this.edit,
    required this.view,
  });
  final TayarakApi api;
  final _Edit edit;
  final AccountView view;
  @override
  State<_EditScreen> createState() => _EditScreenState();
}

class _EditScreenState extends State<_EditScreen> with _Step {
  late final name = TextEditingController(text: widget.view.name);
  final phone = TextEditingController(),
      password = TextEditingController(),
      next = TextEditingController(),
      code = TextEditingController();
  PhoneCode? sent;

  /// The code was right; good for one change of the number.
  String? ticket;

  /// A change was sent and its answer never came, so it may be saved.
  bool unsure = false;

  /// Made with Google and no password yet: Google confirms the person instead.
  bool get google => !widget.view.hasPassword;

  /// Runs a change that may be saved although its answer is lost.
  Future<void> change(Future<void> Function() call) async {
    try {
      await call();
    } on ApiException catch (e) {
      if (e.status == 0 || e.status >= 500) unsure = true;
      rethrow;
    }
  }

  Future<void> changePassword() async {
    try {
      await change(() => widget.api.changePassword(password.text, next.text));
    } on ApiException catch (e) {
      if (!unsure || e.status != 400 || e.known) rethrow;
      throw ApiException(
        400,
        tr(
          'كلمة المرور الحالية غلط، أو الجديدة اتحفظت من أول مرة. جرّب تسجّل دخولك بالجديدة.',
        ),
      );
    }
    finish(tr('كلمة المرور اتغيرت، والأجهزة التانية خرجت.'));
  }

  Future<bool> numberChanged() async =>
      (await widget.api.account()).phone == phoneNumber(phone.text);

  /// After a lost answer the account is read before anything is sent again or refused: it may have the number already.
  Future<void> changeNumber() async {
    if (!unsure || !await numberChanged()) {
      ticket ??= await widget.api.verifyPhoneCode(sent!, code.text);
      try {
        await change(() => widget.api.changePhone(ticket!));
      } on ApiException catch (e) {
        // Used or over: the next press checks the code again.
        if (e.status == 400) ticket = null;
        if (!unsure || !await numberChanged().catchError((_) => false)) {
          rethrow;
        }
      }
    }
    finish(
      google ? tr('الرقم اتغير.') : tr('الرقم اتغير. ادخل بيه المرة الجاية.'),
    );
  }

  @override
  void dispose() {
    for (final field in [name, phone, password, next, code]) {
      field.dispose();
    }
    super.dispose();
  }

  void finish(String message) {
    if (mounted) Navigator.pop(context, message);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(
      context,
      title: {
        _Edit.name: tr('تغيير الاسم'),
        _Edit.phone: tr('تغيير رقم الموبايل'),
        _Edit.password: google ? tr('اعمل كلمة مرور') : tr('تغيير كلمة المرور'),
      }[widget.edit]!,
    ),
    bottomNavigationBar: switch (widget.edit) {
      _Edit.name => foot(tr('حفظ'), () async {
        await widget.api.rename(name.text.trim());
        finish(tr('الاسم اتغير.'));
      }),
      _Edit.password => foot(tr('حفظ'), () async {
        if (google) {
          await widget.api.changePassword(
            null,
            next.text,
            googleToken: await googleProof(widget.api),
          );
          return finish(tr('كلمة المرور اتعملت.'));
        }
        await changePassword();
      }),
      _Edit.phone when sent == null => foot(tr('إرسال الكود'), () async {
        final value = await widget.api.sendPhoneCode(
          CodePurpose.phone,
          phoneNumber(phone.text)!,
          password: google ? null : password.text,
          googleToken: google ? await googleProof(widget.api) : null,
        );
        if (mounted) setState(() => sent = value);
      }),
      _Edit.phone => foot(tr('تأكيد الرقم الجديد'), changeNumber),
    },
    body: PageBody(
      children: [
        Form(
          key: form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: switch (widget.edit) {
              _Edit.name => [
                const SizedBox(height: 6),
                TextFormField(
                  controller: name,
                  maxLength: 80,
                  decoration: InputDecoration(
                    labelText: tr('اسمك'),
                    counterText: '',
                    prefixIcon: const Icon(Icons.person_outline),
                  ),
                  autovalidateMode: recheck,
                  validator: _checkText,
                ),
                const SizedBox(height: 18),
              ],
              _Edit.password => [
                const SizedBox(height: 6),
                if (google)
                  Hint(
                    tr(
                      'حسابك بيدخل بجوجل ومالوش كلمة مرور. هتأكد بحساب جوجل، وبعدها تقدر تدخل بالرقم وكلمة المرور كمان.',
                    ),
                  )
                else
                  PasswordField(password, label: tr('كلمة المرور الحالية')),
                const SizedBox(height: 12),
                PasswordField(
                  next,
                  label: tr('كلمة المرور الجديدة'),
                  fresh: true,
                ),
                Hint(
                  tr('بعد تغيير كلمة المرور، الأجهزة التانية بتخرج من حسابك.'),
                ),
                const SizedBox(height: 18),
              ],
              _Edit.phone when sent == null => [
                const SizedBox(height: 6),
                Hint(
                  tr(
                    'هنبعت كود على الإيميل اللي على حسابك علشان نتأكد إنه انت.',
                  ),
                ),
                const SizedBox(height: 12),
                PhoneField(phone, label: tr('الرقم الجديد')),
                const SizedBox(height: 12),
                if (google)
                  Hint(tr('هتأكد بحساب جوجل قبل ما نبعت الكود.'))
                else
                  PasswordField(password, label: tr('كلمة المرور الحالية')),
                const SizedBox(height: 18),
              ],
              _Edit.phone => [
                CodeStep(
                  controller: code,
                  sentTo: tr('اكتب الكود اللي وصل على إيميلك.'),
                  change: tr('تغيير الرقم'),
                  // Another number starts from the beginning.
                  onChange: busy
                      ? null
                      : () => setState(() {
                          sent = null;
                          ticket = error = null;
                          unsure = false;
                          code.clear();
                        }),
                  wait: null,
                  onResend: null,
                ),
                const SizedBox(height: 18),
              ],
            },
          ),
        ),
      ],
    ),
  );
}
