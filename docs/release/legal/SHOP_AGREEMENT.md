# اتفاقية المحل — طيارك | Shop (merchant) agreement — Tayarak

> **مسودة للمراجعة القانونية (D8) — غير منشورة.**
> **DRAFT for counsel review (D8) — not published.**
>
> مبنية على السلوك المبني (`docs/production/LIVE_COD.md`، `SUBSTITUTIONS.md`، `VARIANTS.md`، `MERCHANT_REPORTS.md`) وقرارات المالك. ما بين [أقواس] ناقص. **⚖** = يؤكده المحامي. ليست رأيًا قانونيًا.
>
> Based on the built behaviour and the owner's decisions. [Brackets] are missing. **⚖** = counsel confirms. Not legal advice.

---

## النص العربي

### 1. الأطراف
اتفاقية بين [الاسم القانوني للشركة] («طيارك») و[اسم المحل، السجل التجاري، البطاقة الضريبية، العنوان] («المحل»)، لعرض منتجات المحل وبيعها لعملاء طيارك وتوصيلها بواسطة مندوبين مستقلين.

### 2. المحل هو البائع
2.1 المحل هو بائع المنتجات للعميل، ومسؤول عن جودتها وصلاحيتها وسلامتها ومطابقتها للوصف وللقانون، وعن تراخيصه. **⚖**
2.2 المنتجات الدوائية والتي تحتاج روشتة **غير مفعلة** على المنصة حتى مراجعة قانونية ومهنية منفصلة.

### 3. الكتالوج والأسعار
3.1 يضيف المحل منتجاته وأقسامها ووصفها وصورها وأسعارها ومخزونها من البوابة، أو باستيراد ملف CSV (حتى 500 صف) بعد معاينة كل صف.
3.2 **تظهر الأسماء والأوصاف والصور التي يضيفها المحل للعملاء فورًا**، والمحل مسؤول عن صحتها. ويجوز لطيارك إخفاء أي منتج أو حذف أي صورة بعد ظهورها. الصور المحذوفة لا يُحتفظ بمحتواها.
3.3 المقاسات والإضافات: لكل مقاس ولكل إضافة سعرها، ويحددها المحل لكل منتج، ويمكنه إيقاف أي خيار مؤقتًا.
3.4 السعر الذي يحدده المحل هو ما يدفعه المندوب للمحل عن البضاعة. **⚖** [هل الأسعار شاملة ضريبة القيمة المضافة — يحدده المحاسب].
3.5 يحدد المحل مواعيد العمل الأسبوعية والإجازات والإغلاق المؤقت، ويمكنه فتح الفرع أو إغلاقه وتحديد وقت التجهيز.

### 4. استلام الطلبات
4.1 يقبل المحل الطلب أو يرفض جزءه. الرفض يعيد المنتجات للمخزون ولا يدفع العميل ثمنها.
4.2 إذا لم يقبل المحل خلال [عدد الدقائق — `LIVE_COD_SHOP_ACCEPT_MINUTES`] يتواصل معه فريق طيارك.
4.3 إذا نقص منتج قبل أن يصبح الطلب «جاهز»، يقترح المحل بديلًا أو يحذفه. **أي بديل أغلى يحتاج موافقة العميل.**
4.4 يرى المحل طلبه فقط، **دون رقم هاتف العميل**، ويمكنه مراسلة العميل والمندوب حيث تكون المحادثة مفعّلة.

### 5. الدفع من المندوب والتسليم
5.1 **يدفع المندوب للمحل قيمة البضاعة نقدًا بالكامل عند الاستلام.** يؤكد المحل في البوابة استلام المبلغ أو يعترض عليه.
5.2 **لا يُسلّم المحل البضاعة إلا بعد تأكيد الدفع**، ثم يسجّل التسليم.
5.3 لا تحصّل طيارك قيمة البضاعة نيابة عن المحل، ولا تخصم منها أي عمولة.

### 6. الرسوم والعمولة
6.1 **عمولة طيارك تُحسب على رسوم التوصيل فقط ويدفعها المندوب**؛ لا تُحسب على مبيعات المحل.
6.2 [أي اشتراك أو رسوم على المحل — لا يوجد في النظام حاليًا. أي رسوم مستقبلية تحتاج قرارًا من المالك وتعديلًا مكتوبًا لهذه الاتفاقية].
6.3 لا عروض ولا خصومات ممولة من المحل في المرحلة التجريبية (قرار D12).

### 7. الإلغاء والإرجاع
7.1 إذا أُلغي طلب قبل أن يدفع المندوب، تعود المنتجات للمخزون فورًا.
7.2 **إذا أُلغي بعد الدفع:** يعيد المندوب البضاعة، **ويرد المحل للمندوب ما دفعه**، ويؤكد المحل ذلك، ثم يسجّل عودة البضاعة.
7.3 **الإرجاع بعد التسليم** خلال 48 ساعة وفق [سياسة الإرجاع](RETURNS_AND_REFUNDS.md): يقرر فريق طيارك قبول الإرجاع، ويؤكد المحل استلام البضاعة وهل تعود للبيع، **ويتحمل المحل رد قيمة البضاعة للعميل** (قرار D4). البضاعة التالفة أو منتهية الصلاحية لا تعود للمخزون. **⚖** [آلية الرد للعميل ومهلتها — لم تُبنَ في النظام].

### 8. التقارير والمستندات
8.1 يرى المحل تقارير المبيعات حسب القسم والمنتج والفرع واليوم، والمرتجعات منفصلة، ويمكنه تنزيلها.
8.2 ما تعرضه البوابة «إيصالات» وليست فواتير ضريبية؛ الفوترة الإلكترونية للمحل مسؤوليته (قرار D16 مفتوح لطيارك).

### 9. التقييمات
يمكن للعملاء تقييم المحل خلال 7 أيام من التسليم. لا يظهر اسم الكاتب. يمكن للمحل الإبلاغ عن تقييم مسيء.

### 10. الحساب والأمان
كلمة مرور حساب المحل 15 حرفًا على الأقل، والتحقق بخطوتين متاح. الإجراءات مسجّلة في سجل التدقيق. حذف حساب المحل يتم عبر الإدارة.

### 11. البيانات
يلتزم المحل باستخدام بيانات العملاء في تنفيذ الطلب فقط، وعدم الاحتفاظ بها أو استخدامها لأغراض أخرى. **⚖** [بند معالجة البيانات وفق القانون 151 لسنة 2020].

### 12. المدة والإنهاء والقانون
**⚖** [مدة الاتفاقية، الإنهاء والإخطار، الإيقاف، القانون الحاكم، حل النزاعات].

---

## English mirror

### 1. Parties
Agreement between [company legal name] ("Tayarak") and [shop name, commercial registry, tax card, address] ("the Shop"), for listing and selling the Shop's products to Tayarak customers, delivered by independent Riders.

### 2. The Shop is the seller
2.1 The Shop sells the products to the customer and answers for their quality, expiry, safety, conformity with the description and the law, and for its own licences. **⚖**
2.2 Medicines and prescription products are **not enabled** on the platform pending a separate legal and professional review.

### 3. Catalogue and prices
3.1 The Shop adds products, sections, descriptions, pictures, prices and stock in the portal, or imports a CSV file (up to 500 rows) after a row-by-row preview.
3.2 **Names, descriptions and pictures the shop adds show to customers at once**, and the shop is responsible for them. Tayarak may hide any product or remove any picture afterwards. The content of a removed picture is not kept.
3.3 Sizes and add-ons: each size and each add-on has its own price, set by the Shop per product; any option can be switched off for a while.
3.4 The Shop's price is what the Rider pays the Shop for the goods. **⚖** [Whether prices include VAT — the accountant decides].
3.5 The Shop sets weekly hours, holidays and temporary closures, can open or close the branch, and sets the preparation time.

### 4. Taking orders
4.1 The Shop accepts an order or refuses its part. A refusal restocks the products and the customer does not pay for them.
4.2 If the Shop has not accepted within [minutes — `LIVE_COD_SHOP_ACCEPT_MINUTES`], Tayarak staff call it.
4.3 If an item is missing before the order is "ready", the Shop proposes a replacement or removes it. **A more expensive replacement needs the customer's consent.**
4.4 The Shop sees only its own order, **without the customer's phone number**, and can message the customer and the Rider where chat is on.

### 5. Payment by the Rider and handover
5.1 **The Rider pays the Shop the full goods total in cash at pickup.** The Shop confirms receipt in the portal or disputes it.
5.2 **The Shop hands the goods over only after confirming the payment**, then records the handover.
5.3 Tayarak does not collect the goods value on the Shop's behalf and deducts no commission from it.

### 6. Fees and commission
6.1 **Tayarak's commission is on the delivery fee only and is paid by the Rider**; it is not charged on the Shop's sales.
6.2 [Any subscription or fee for the Shop — none exists in the system today. Any future fee needs an owner decision and a written amendment].
6.3 No shop-funded promotions or discounts in the pilot (decision D12).

### 7. Cancellations and returns
7.1 If an order is cancelled before the Rider paid, the products are restocked at once.
7.2 **If cancelled after payment:** the Rider brings the goods back, **the Shop pays the Rider back what was paid**, confirms it, then records the goods as returned.
7.3 **Returns after delivery** within 48 hours under the [returns policy](RETURNS_AND_REFUNDS.md): Tayarak staff decide whether to accept, the Shop confirms it got the goods back and whether they go back on sale, **and the Shop refunds the goods value to the customer** (decision D4). Damaged or expired goods are not restocked. **⚖** [How and when the customer is paid back — not built in the system].

### 8. Reports and documents
8.1 The Shop sees sales by section, product, branch and day, with returns listed separately, and can download them.
8.2 The portal shows "receipts", not tax invoices; the Shop's own e-invoicing is its responsibility (decision D16 is open for Tayarak).

### 9. Ratings
Customers may rate the Shop within 7 days of delivery. The writer's name is not shown. The Shop may report an abusive review.

### 10. Account and security
Shop passwords are at least 15 characters; two-step sign-in is available. Actions are recorded in the audit log. Shop accounts are deleted through an administrator.

### 11. Data
The Shop uses customer data only to fulfil the order and does not keep or reuse it. **⚖** [Data-processing clause under Law 151 of 2020].

### 12. Term, termination and law
**⚖** [Term, termination and notice, suspension, governing law, dispute resolution].
