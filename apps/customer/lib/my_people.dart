import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'connected_customer.dart' show ApiWork, sessionLost;
import 'customer_design.dart';
import 'doctors_common.dart';

/// Opens the form for somebody new, for oneself ([self]) or for a change of [person]. Answers with the person's id once
/// it is saved.
Future<String?> openPersonForm(
  BuildContext context,
  TayarakApi api, {
  FamilyPerson? person,
  bool self = false,
  String? name,
  String? save,
}) => Navigator.push<String>(
  context,
  MaterialPageRoute(
    builder: (_) => PersonForm(
      api: api,
      person: person,
      self: self || (person?.isSelf ?? false),
      name: name,
      save: save,
    ),
  ),
);

/// «ضيف حد من ناسك»: written once, and then chosen with one press for every booking.
class PersonForm extends StatefulWidget {
  const PersonForm({
    super.key,
    required this.api,
    this.person,
    this.self = false,
    this.name,
    this.save,
  });
  final TayarakApi api;
  final FamilyPerson? person;

  /// The customer's own details: no question about who they are to the customer, and their own number is known.
  final bool self;
  final String? name;

  /// The words of the button; «احفظ» without it.
  final String? save;
  @override
  State<PersonForm> createState() => _PersonFormState();
}

class _PersonFormState extends State<PersonForm> with ApiWork {
  final form = GlobalKey<FormState>();
  late final name = TextEditingController(
    text: widget.person?.name ?? widget.name ?? '',
  );
  late final age = TextEditingController(text: _age(widget.person));
  late final phone = TextEditingController(
    text: widget.person?.phone == null ? '' : shownPhone(widget.person!.phone!),
  );
  late String? relation = widget.self ? 'SELF' : widget.person?.relation;
  late String? sex = widget.person?.sex;

  /// A choice was missing when the button was pressed.
  bool missing = false;

  /// One key for the same words, so that a lost answer and a second press add one person.
  String key = mutationKey();
  static String _age(FamilyPerson? person) =>
      person == null ? '' : '${person.age}';

  @override
  void dispose() {
    name.dispose();
    age.dispose();
    phone.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    final typed = form.currentState!.validate();
    setState(() => missing = relation == null || sex == null);
    if (!typed || missing || busy) return;
    final years = int.parse(age.text), old = widget.person;
    await work(() async {
      try {
        final id = await widget.api.savePerson(
          id: old?.id,
          relation: relation!,
          name: name.text.trim(),
          // The year stays as it was when the age did.
          birthYear: old != null && years == old.age
              ? old.birthYear
              : clinicYear(serviceNow()) - years,
          sex: sex!,
          phone: phone.text.trim().isEmpty ? null : phoneNumber(phone.text),
          key: key,
        );
        if (mounted) Navigator.pop(context, id);
      } on ApiException catch (e) {
        // Refused: what is sent next is another request. Without an answer it may have been saved: the same one again.
        if (e.status >= 400 && e.status < 500) key = mutationKey();
        rethrow;
      }
    });
  }

  void changed(VoidCallback change) => setState(() {
    change();
    key = mutationKey();
  });

  Widget label(String words, {bool wrong = false}) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 4),
    child: Text(
      words,
      style: TextStyle(
        color: wrong ? errorInk : tayarakMuted,
        fontSize: 13.5,
        fontWeight: FontWeight.w700,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: tayarakBar(
      context,
      title: widget.self
          ? tr('بياناتك')
          : widget.person == null
          ? tr('ضيف حد من ناسك')
          : tr('عدّل البيانات'),
    ),
    bottomNavigationBar: BottomBar(
      problem: error,
      child: FilledButton(
        key: const Key('save-person'),
        onPressed: busy ? null : submit,
        child: busy ? const ButtonBusy() : Text(widget.save ?? tr('احفظ')),
      ),
    ),
    body: Form(
      key: form,
      child: PageBody(
        children: [
          TextFormField(
            key: const Key('person-name'),
            controller: name,
            maxLength: 80,
            textInputAction: TextInputAction.next,
            autovalidateMode: recheck,
            onChanged: (_) => key = mutationKey(),
            decoration: InputDecoration(
              labelText: tr('الاسم'),
              prefixIcon: const Icon(Icons.person_outline_rounded),
              counterText: '',
            ),
            validator: (value) => (value?.trim().length ?? 0) < 2
                ? tr('اكتب الاسم اللي العيادة هتنادي عليه')
                : null,
          ),
          if (!widget.self) ...[
            label(tr('يقرب لك إيه؟'), wrong: missing && relation == null),
            Wrap(
              spacing: 8,
              children: [
                for (final (id, words) in [
                  ('SIBLING', tr('أخ / أخت')),
                  ('PARENT', tr('والد / والدة')),
                  ('CHILD', tr('ابن / بنت')),
                  ('SPOUSE', tr('زوج / زوجة')),
                  ('OTHER', tr('حد تاني')),
                ])
                  V5Chip(
                    label: words,
                    outlined: true,
                    selected: relation == id,
                    onTap: () => changed(() => relation = id),
                  ),
              ],
            ),
          ],
          const SizedBox(height: 14),
          TextFormField(
            key: const Key('person-age'),
            controller: age,
            keyboardType: TextInputType.number,
            inputFormatters: [latinDigits],
            maxLength: 3,
            textInputAction: TextInputAction.next,
            autovalidateMode: recheck,
            onChanged: (_) => key = mutationKey(),
            decoration: InputDecoration(
              labelText: tr('السن'),
              hintText: tr('بالسنين، ولو أقل من سنة اكتب 0'),
              prefixIcon: const Icon(Icons.cake_outlined),
              counterText: '',
            ),
            validator: (value) {
              final years = int.tryParse(value ?? '');
              return years == null || years < 0 || years > 120
                  ? tr('اكتب السن بالسنين')
                  : null;
            },
          ),
          label(tr('النوع'), wrong: missing && sex == null),
          Segmented<String?>(
            value: sex,
            options: [('MALE', tr('ذكر')), ('FEMALE', tr('أنثى'))],
            onChanged: (value) => changed(() => sex = value),
          ),
          if (missing)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Semantics(
                liveRegion: true,
                child: Text(
                  relation == null
                      ? tr('اختار يقرب لك إيه.')
                      : sex == null
                      ? tr('اختار ذكر أو أنثى.')
                      : '',
                  style: const TextStyle(color: errorInk, fontSize: 13),
                ),
              ),
            ),
          if (!widget.self) ...[
            const SizedBox(height: 14),
            TextFormField(
              key: const Key('person-phone'),
              controller: phone,
              keyboardType: TextInputType.phone,
              inputFormatters: [latinDigits],
              maxLength: 20,
              autovalidateMode: recheck,
              onChanged: (_) => key = mutationKey(),
              decoration: InputDecoration(
                labelText: tr('موبايله (اختياري)'),
                hintText: tr('لو العيادة احتاجت تكلمه'),
                prefixIcon: const Icon(Icons.call_outlined),
                counterText: '',
              ),
              validator: (value) =>
                  (value?.trim().isEmpty ?? true) || phoneNumber(value!) != null
                  ? null
                  : tr('اكتب رقم زي 01012345678'),
            ),
          ],
          const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.lock_outline, color: tayarakMuted, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  tr(
                    'البيانات دي بتشوفها إنت والعيادة اللي هتحجز فيها بس، وتقدر تمسحها في أي وقت.',
                  ),
                  style: const TextStyle(
                    color: tayarakMuted,
                    fontSize: 13,
                    height: 1.6,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

/// The turning circle inside a button while its step is on the way.
class ButtonBusy extends StatelessWidget {
  const ButtonBusy({super.key});
  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: 22,
    child: CircularProgressIndicator(
      strokeWidth: 2.5,
      semanticsLabel: tr('جاري التحديث'),
    ),
  );
}

/// «ناسي» in «حسابي»: everybody the customer books for, to change or to take off, and who sees what is written there.
class MyPeopleScreen extends StatefulWidget {
  const MyPeopleScreen({super.key, required this.api});
  final TayarakApi api;
  @override
  State<MyPeopleScreen> createState() => _MyPeopleScreenState();
}

class _MyPeopleScreenState extends State<MyPeopleScreen> with ApiWork {
  FamilyList? list;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => load());
  }

  Future<void> load() => work(() async {
    final next = await widget.api.myPeople();
    if (mounted) setState(() => list = next);
  });

  Future<void> edit([FamilyPerson? person]) async {
    if (await openPersonForm(context, widget.api, person: person) != null) {
      await load();
    }
  }

  Future<void> remove(FamilyPerson person) async {
    final name = {'name': isolate(calledName(person.name))};
    final booked = person.openBookings > 0;
    final sure = await askSure(
      context,
      title: person.isSelf ? tr('تمسح بياناتك؟') : tr('تمسح {name}؟', name),
      message: booked
          ? tr('فيه حجز شغال وهيتلغي، والبيانات هتتمسح من عندك ومن العيادات.')
          : tr('البيانات هتتمسح من عندك ومن العيادات اللي حجزت فيها.'),
      yes: booked ? tr('امسح والغي الحجز') : tr('امسح'),
      no: tr('لأ، سيبه'),
    );
    if (!sure || !mounted) return;
    await work(() async {
      try {
        await widget.api.removePerson(
          person.id,
          cancelBookings: booked,
          key: mutationKey(),
        );
      } finally {
        // Refused or done, the list shows how it stands now.
        try {
          final next = await widget.api.myPeople();
          if (mounted) setState(() => list = next);
        } on ApiException {
          // The answer of the step itself matters more.
        }
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final all = list;
    return Scaffold(
      appBar: tayarakBar(context, title: tr('ناسي')),
      body: !widget.api.authenticated
          ? sessionLost(context)
          : PageBody(
              onRefresh: load,
              children: [
                stateNotice(),
                if (all == null && error == null) const LoadingState(),
                if (all != null && all.items.isEmpty)
                  EmptyState(
                    icon: Icons.groups_outlined,
                    title: tr('لسه ماضفتش حد'),
                    message: tr(
                      'ضيف أخوك أو والدتك مرة واحدة، وبعدها احجزلهم بضغطة.',
                    ),
                  ),
                for (final person in all?.items ?? const <FamilyPerson>[]) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    child: Row(
                      children: [
                        InitialDisc(person.name),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                personTitle(
                                  person.relation,
                                  person.sex,
                                  person.name,
                                ),
                                style: const TextStyle(
                                  fontSize: 15.5,
                                  height: 1.4,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              Text(
                                [
                                  ageText(person.age),
                                  if (person.openBookings > 0) tr('حجز شغال'),
                                ].join(' • '),
                                style: const TextStyle(
                                  color: tayarakMuted,
                                  fontSize: 13,
                                ),
                              ),
                            ],
                          ),
                        ),
                        DiscButton(
                          icon: Icons.edit_outlined,
                          tooltip: tr('عدّل بيانات {name}', {
                            'name': isolate(person.name),
                          }),
                          onPressed: busy ? null : () => edit(person),
                        ),
                        DiscButton(
                          icon: Icons.delete_outline_rounded,
                          color: tayarakDeepRed,
                          tooltip: tr('امسح {name}', {
                            'name': isolate(person.name),
                          }),
                          onPressed: busy ? null : () => remove(person),
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                ],
                if (all != null) ...[
                  const SizedBox(height: 16),
                  OutlinedButton.icon(
                    key: const Key('add-person'),
                    onPressed: busy ? null : edit,
                    icon: const Icon(Icons.person_add_alt_1_outlined, size: 20),
                    label: Text(
                      all.items.isEmpty
                          ? tr('ضيف حد من ناسك')
                          : tr('ضيف حد تاني'),
                    ),
                  ),
                  const SizedBox(height: 10),
                  const _WhoSees(),
                ],
              ],
            ),
    );
  }
}

/// «مين يشوف بيانات ناسك؟»
class _WhoSees extends StatelessWidget {
  const _WhoSees();
  @override
  Widget build(BuildContext context) => Panel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Icon(Icons.lock_outline, color: successInk, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                tr('مين يشوف بيانات ناسك؟'),
                style: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ],
        ),
        for (final (sees, who) in [
          (true, tr('إنت')),
          (true, tr('العيادة اللي حجزت فيها بس')),
          (false, tr('أي عيادة أو محل أو مندوب تاني')),
        ])
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(
              children: [
                Icon(
                  sees ? Icons.check_circle : Icons.cancel,
                  color: sees ? successInk : tayarakMuted,
                  size: 20,
                  semanticLabel: sees ? tr('يشوف') : tr('مايشوفش'),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(who, style: const TextStyle(fontSize: 14)),
                ),
              ],
            ),
          ),
      ],
    ),
  );
}
