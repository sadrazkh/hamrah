# فرهنگ داده و کلیدهای ارتباطی

نسخهٔ ۰٫۶ · [مدل دامنه](11-domain.md) · [نمودار تعاملی](13-erd.html) · [مدل ساختاریافته برای ایجنت‌ها](14-schema.json)

این فهرست منطقی شامل ۷۳ موجودیت و ۱۵۴ رابطهٔ صریح است. مدل ترکیبی دستگاه و سرور است و نصب همهٔ جدول‌ها در هر محیط مدنظر نیست. هر پیوند به ریشهٔ فضا یک رابطه به شمار آمده است. پیشنهاد جدول‌ها، نوع ستون، شاخص‌ها و ترتیب اجرا تا بازبینی فنی قابل تغییر است.

| محدوده | محل و معنا |
|---|---|
| ریشهٔ فضا | در دستگاه بدون ثبت‌نام هم وجود دارد. فقط برای حساب متصل نسخهٔ سروری دارد. |
| محلی و قابل همگام‌سازی | وضعیت دامنه در اندروید و وب مورداعتماد. با فعال کردن همگام‌سازی، تصویر مجاز در سرور ذخیره می‌شود. |
| فقط روی دستگاه | داده‌های عملیاتی و مجوزهای هر نصب. در سرور جدول همتای مستقیم ندارند. |
| فقط سرور | هویت، عضویت، رسید و ارسال یا تجارت. کلاینت فقط پاسخ مجاز سرویس را می‌بیند. |

**خواندن مدل** — کلید اصلی هر جدول وابسته به فضا ترکیب شناسهٔ فضا و رکورد است. ارجاع به والد فضادار هم همین دو ستون را بررسی می‌کند. در کلید اختیاری فقط شناسهٔ مقصد می‌تواند خالی باشد. تعداد والد، تعداد ارجاع همان ردیف به والد است. تعداد فرزند، تعداد ردیف‌های ممکن از آن نوع برای یک والد است. قاعدهٔ دو ردیف یا بیشتر برای سند قطعی به اعتبارسنجی فراتر از کلید خارجی نیاز دارد.

**فازبندی پیشنهادی** — ۴۸ موجودیت برای مسیر پایهٔ کامل، ۱۸ برای تکمیل دامنه، ۱ برای ورودی فایل آینده و ۶ برای آمادگی تجاری. برای نخستین آزمایش از برش کوچک‌تر [مدل دامنه](11-domain.md) استفاده شود. ستون ارجاع اختیاری به گام بعد، همراه با کلید و شاخصش در همان گام اضافه شود.

**قاعدهٔ عمومی** — زمان ساخت اجباری است. رکوردهای قابل همگام‌سازی دارای نسخهٔ افزایشی و زمان تغییرند. نشان حذف برای انتشار حذف تعریف می‌شود. پاک‌کردن مستقیم سند قطعی مجاز نیست. قیدهای یکتا روی فیلدهای اختیاری فقط مقدارهای غیرخالی را محدود می‌کنند. شاخص‌ها نامزدند و پیش از اعمال با الگوی خواندن و هزینهٔ نوشتن بررسی شوند.

**فیلدهای منطقی** — شکل انواع، نگاشت سروری پیشنهادی است. روی دستگاه شناسه به متن یا بایت، زمان به قالب استاندارد بدون افت دقت موردنیاز، دادهٔ ساختاریافته به متن نسخه‌دار و پول به عدد صحیح نگاشت می‌شود. نشانی عمومی فایل، کلید سرویس یا متن پیامک در ستون‌های انعطاف‌پذیر قرار نگیرد. شناسه‌های منطقی وابسته به نوع مانند مقصد تاریخچه و نتیجهٔ تأیید، کلید خارجی فیزیکی ندارند و باید با نوع مجاز و فضای یکسان اعتبارسنجی شوند.

## ۱. هویت و فضای شخصی

کاربر ابری می‌تواند چند هویت و دستگاه داشته باشد. فضای محلی پیش از ایجاد حساب نیز وجود دارد.

### کاربر ابری · `app_user`

فقط سرور، سراسری · مسیر پایه · کلید اصلی `id`

هویت داخلی ثابت، وضعیت فعال یا بسته. مهمان محلی به این ردیف نیاز ندارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `display_name` | `text` | بله | — | — |
| `locale` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `closed_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی ندارد

### هویت ورود · `identity`

فقط سرور، سراسری · مسیر پایه · کلید اصلی `id`

ابتدا مالکیت اثبات شود. اتصال دوبارهٔ هویت لغوشده نیازمند اعتبارسنجی است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `user_id` | `uuid` | بله | `app_user` · `1` | `0..*` |
| `provider` | `text` | بله | — | — |
| `subject` | `text` | بله | — | — |
| `verified_at` | `timestamptz` | خیر | — | — |
| `revoked_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(provider, subject)`

شاخص‌های پیشنهادی `(user_id)`

### نصب متصل · `device`

فقط سرور، سراسری · مسیر پایه · کلید اصلی `id`

هر نصب برای هر حساب رکورد جدا دارد. لغو دسترسی، دادهٔ آفلاین را از راه دور تضمینی پاک نمی‌کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `user_id` | `uuid` | بله | `app_user` · `1` | `0..*` |
| `platform` | `text` | بله | — | — |
| `label` | `text` | بله | — | — |
| `last_seen_at` | `timestamptz` | خیر | — | — |
| `revoked_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(user_id, revoked_at)`

### فضای شخصی · `workspace`

ریشهٔ فضا در دستگاه و سرور · مسیر پایه · کلید اصلی `id`

نوع فعلی شخصی، واحد نمایش اولیه تومان، گزینهٔ دیگر ریال. کلید محلی می‌تواند قبل از ورود ساخته شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `name` | `text` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `calendar` | `text` | بله | — | — |
| `display_unit` | `text` | بله | — | — |
| `locale` | `text` | بله | — | — |
| `archived_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی ندارد

### عضویت فضای ابری · `membership`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

در نسخهٔ اول دقیقاً یک مالک فعال در هر فضای ابری و هیچ عضو مشترک.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `user_id` | `uuid` | بله | `app_user` · `1` | `0..*` |
| `role` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `joined_at` | `timestamptz` | بله | — | — |
| `ended_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, user_id)`

شاخص‌های پیشنهادی `(workspace_id, state, role)`، `(user_id)`

### ترجیحات شخصی · `preference`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

پنهان‌سازی ماژول داده را حذف نمی‌کند. تنظیمات شخصی پیش از اشتراک گروهی به سطح عضو تفکیک شوند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `area` | `text` | بله | — | — |
| `settings` | `jsonb` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, area)`

شاخص‌های پیشنهادی ندارد

### انتخاب‌های این نصب · `local_policy`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

برای هر فضای محلی فقط یک ردیف. رضایت‌ها مستقل و دسترسی واقعی سیستم جداگانه بررسی شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..1` |
| `id` | `uuid` | بله | — | — |
| `sync_enabled` | `boolean` | بله | — | — |
| `allow_cloud_voice` | `boolean` | بله | — | — |
| `allow_external_text` | `boolean` | بله | — | — |
| `allow_sms` | `boolean` | بله | — | — |
| `changed_at` | `timestamptz` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id)`

شاخص‌های پیشنهادی ندارد

### اتصال مهمان · `import_session`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

قبل از ادغام، مقصد و موارد مشترک بازبینی شوند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `member_id` | `uuid` | بله | `membership` · `1` | `0..*` |
| `source_key` | `uuid` | بله | — | — |
| `state` | `text` | بله | — | — |
| `preview_digest` | `text` | بله | — | — |
| `confirmed_at` | `timestamptz` | خیر | — | — |
| `finished_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, source_key)`

شاخص‌های پیشنهادی `(workspace_id, member_id, state)`

### تطبیق قلم مهمان · `import_item`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

مقصد از نوع مشخص است. پیوند به خرید موجود نباید اثر مالی جدید ایجاد کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `session_id` | `uuid` | بله | `import_session` · `1` | `0..*` |
| `entity_kind` | `text` | بله | — | — |
| `source_id` | `uuid` | بله | — | — |
| `target_id` | `uuid` | خیر | — | — |
| `decision` | `text` | بله | — | — |
| `status` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, session_id, entity_kind, source_id)`

شاخص‌های پیشنهادی ندارد

## ۲. حساب‌ها و دفتر مالی

هر سند قطعی به دو یا چند ردیف متوازن وابسته است. گزارش از ردیف‌ها ساخته می‌شود.

### حساب دفتر · `ledger_account`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

دارایی، بدهی، حقوق مالکانه، هزینه یا درآمد. فقط IRR. حساب دارای گردش بایگانی می‌شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `name` | `text` | بله | — | — |
| `class` | `text` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `currency` | `text` | بله | — | — |
| `archived_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, class, archived_at)`

### تنظیم موجودی حساب · `balance_policy`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

برای هر حساب پولی، وضعیت نامعلوم، صفر معلوم یا ماندهٔ آغازین ثبت‌شده. سیاست نامعلوم و منفی مستقل‌اند. پیش‌فرض هر دو هشدار و امکان ثبت با تأیید کاربر است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `account_id` | `uuid` | بله | `ledger_account` · `1` | `0..1` |
| `opening_state` | `text` | بله | — | — |
| `opening_date` | `date` | خیر | — | — |
| `opening_entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `unknown_policy` | `text` | بله | — | — |
| `negative_policy` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, account_id)`، `(workspace_id, opening_entry_id)`

شاخص‌های پیشنهادی ندارد

### کارت یا ابزار پرداخت · `payment_method`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

شمارهٔ کامل کارت نگهداری نشود. چند کارت می‌توانند به یک حساب اشاره کنند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `account_id` | `uuid` | بله | `ledger_account` · `1` | `0..*` |
| `alias` | `text` | بله | — | — |
| `last_four` | `text` | خیر | — | — |
| `bank_code` | `text` | خیر | — | — |
| `archived_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, account_id)`

### دسته یا زیردسته · `category`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

حساب هزینه یا درآمد، بدون چرخه. ردیف سند به حساب دفتر این دسته متصل است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `account_id` | `uuid` | بله | `ledger_account` · `1` | `0..1` |
| `parent_id` | `uuid` | خیر | `category` · `0..1` | `0..*` |
| `title` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, account_id)`

شاخص‌های پیشنهادی `(workspace_id, parent_id)`

### سند قطعی · `entry`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

هر فرمان می‌تواند چند سند بسازد. اصلاح، سند معکوس و سند جایگزین را هم‌زمان می‌سازد. ثبت قطعی تغییرناپذیر است. اصلاح مبلغ به روز خرید برمی‌گردد و زمان ویرایش در تاریخچه می‌ماند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `operation_id` | `uuid` | بله | — | — |
| `ordinal` | `integer` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `occurred_at` | `timestamptz` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `business_date` | `date` | بله | — | — |
| `description` | `text` | خیر | — | — |
| `reverses_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `replaces_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, operation_id, ordinal)`، `(workspace_id, reverses_id)`، `(workspace_id, replaces_id)`

شاخص‌های پیشنهادی `(workspace_id, business_date, kind)`

### ردیف سند · `posting`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

مبلغ صحیح مثبت، سمت بدهکار یا بستانکار. حداقل دو ردیف و توازن کامل در هر سند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `entry_id` | `uuid` | بله | `entry` · `1` | `2..*` |
| `account_id` | `uuid` | بله | `ledger_account` · `1` | `0..*` |
| `line_no` | `integer` | بله | — | — |
| `side` | `text` | بله | — | — |
| `amount_irr` | `bigint` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, entry_id, line_no)`

شاخص‌های پیشنهادی `(workspace_id, account_id, entry_id)`

### نشانهٔ بانکی روی دستگاه · `bank_hint`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

شناسهٔ پیام تکراری ملاک است. مبلغ و زمان به‌تنهایی یکتا نیستند. متن خام، ماندهٔ پیامک و رمز ذخیره نشوند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `method_id` | `uuid` | خیر | `payment_method` · `0..1` | `0..*` |
| `fingerprint` | `text` | بله | — | — |
| `amount_irr` | `bigint` | بله | — | — |
| `occurred_at` | `timestamptz` | بله | — | — |
| `direction` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..*` |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, fingerprint)`

شاخص‌های پیشنهادی `(workspace_id, state, occurred_at)`، `(workspace_id, method_id)`، `(workspace_id, entry_id)`

### بودجهٔ دوره · `budget`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

شروع شامل و پایان خارج بازه است. بدون دسته یعنی کل هزینه‌ها.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `title` | `text` | بله | — | — |
| `starts_on` | `date` | بله | — | — |
| `ends_before` | `date` | بله | — | — |
| `limit_irr` | `bigint` | بله | — | — |
| `calendar` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, starts_on, ends_before)`

### دسته در بودجه · `budget_category`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

عضویت هم‌زمان والد و فرزند نباید جمع را دوباره بشمارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `budget_id` | `uuid` | بله | `budget` · `1` | `0..*` |
| `category_id` | `uuid` | بله | `category` · `1` | `0..*` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, budget_id, category_id)`

شاخص‌های پیشنهادی `(workspace_id, category_id)`

### هدف پس‌انداز · `saving_goal`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

مبلغ هدف مثبت. پیشرفت از تخصیص خالص ردیف‌های واقعی است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `goal_id` | `uuid` | بله | `goal` · `1` | `0..1` |
| `account_id` | `uuid` | بله | `ledger_account` · `1` | `0..*` |
| `target_irr` | `bigint` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, goal_id)`

شاخص‌های پیشنهادی `(workspace_id, account_id)`

### سهم پس‌انداز · `saving_allocation`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

سهم علامت‌دار هم‌جهت با اثر ردیف روی حساب هدف است. قدر مطلق مجموع تخصیص‌ها از ردیف بیشتر نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `saving_id` | `uuid` | بله | `saving_goal` · `1` | `0..*` |
| `posting_id` | `uuid` | بله | `posting` · `1` | `0..*` |
| `amount_irr` | `bigint` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, saving_id, posting_id)`

شاخص‌های پیشنهادی `(workspace_id, posting_id)`

## ۳. بدهی، اقساط و چک

برنامهٔ پرداخت از سند پرداخت جداست. تخصیص، تسویهٔ جزئی را به سررسید پیوند می‌دهد.

### طرف حساب · `person`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

نام یکتا نیست. دو نفر هم‌نام با شناسه و توضیح جدا می‌شوند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `display_name` | `text` | بله | — | — |
| `hint` | `text` | خیر | — | — |
| `archived_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, display_name)`

### طلب، بدهی یا وام · `obligation`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

یک حساب تفصیلی اختصاصی، مبلغ اصل مثبت. قرارداد پیشنهادی قبل از فعال شدن مانده ایجاد نمی‌کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `person_id` | `uuid` | بله | `person` · `1` | `0..*` |
| `ledger_id` | `uuid` | بله | `ledger_account` · `1` | `0..1` |
| `opening_entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..*` |
| `direction` | `text` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `principal_irr` | `bigint` | بله | — | — |
| `starts_on` | `date` | بله | — | — |
| `rule_id` | `uuid` | خیر | `recurrence` · `0..1` | `0..*` |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, ledger_id)`

شاخص‌های پیشنهادی `(workspace_id, person_id, state)`، `(workspace_id, opening_entry_id)`، `(workspace_id, rule_id)`

### سررسید و قسط · `installment`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

حتی طلب یکجا یک ردیف دارد. مجموع اصل اقساط با اصل قرارداد سازگار باشد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `obligation_id` | `uuid` | بله | `obligation` · `1` | `0..*` |
| `sequence_no` | `integer` | بله | — | — |
| `due_on` | `date` | بله | — | — |
| `principal_irr` | `bigint` | بله | — | — |
| `fee_irr` | `bigint` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, obligation_id, sequence_no)`

شاخص‌های پیشنهادی `(workspace_id, state, due_on)`

### تخصیص تسویه · `settlement`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

سهم اصل و هزینه جدا و غیرمنفی. معکوس با پیوند به تخصیص اصلی از مانده کسر معکوس می‌شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `installment_id` | `uuid` | بله | `installment` · `1` | `0..*` |
| `entry_id` | `uuid` | بله | `entry` · `1` | `0..*` |
| `principal_irr` | `bigint` | بله | — | — |
| `fee_irr` | `bigint` | بله | — | — |
| `reverses_id` | `uuid` | خیر | `settlement` · `0..1` | `0..1` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, installment_id, entry_id)`، `(workspace_id, reverses_id)`

شاخص‌های پیشنهادی `(workspace_id, entry_id)`

### چک دریافتی یا پرداختی · `cheque`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

دریافت یا صدور چک، پرداخت وجه فرض نشود. وصول مرتبط به قسط یک سند مشترک دارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `person_id` | `uuid` | بله | `person` · `1` | `0..*` |
| `installment_id` | `uuid` | خیر | `installment` · `0..1` | `0..*` |
| `direction` | `text` | بله | — | — |
| `reference_hint` | `text` | بله | — | — |
| `amount_irr` | `bigint` | بله | — | — |
| `due_on` | `date` | بله | — | — |
| `status` | `text` | بله | — | — |
| `cleared_entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, cleared_entry_id)`

شاخص‌های پیشنهادی `(workspace_id, status, due_on)`، `(workspace_id, person_id)`، `(workspace_id, installment_id)`

### پرداخت دوره‌ای · `payment_plan`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

اجاره یا قبض با مبلغ قابل اصلاح، صرف ایجاد برنامه خرج نیست.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `rule_id` | `uuid` | بله | `recurrence` · `1` | `0..*` |
| `title` | `text` | بله | — | — |
| `account_id` | `uuid` | خیر | `ledger_account` · `0..1` | `0..*` |
| `category_id` | `uuid` | خیر | `category` · `0..1` | `0..*` |
| `expected_irr` | `bigint` | خیر | — | — |
| `status` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, rule_id)`، `(workspace_id, account_id)`، `(workspace_id, category_id)`

### نوبت پرداخت · `payment_due`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

سررسید فقط یادآوری و پیش‌نویس می‌سازد. تا تأیید پرداخت واقعی سند مالی ثبت نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `plan_id` | `uuid` | بله | `payment_plan` · `1` | `0..*` |
| `slot_key` | `text` | بله | — | — |
| `due_on` | `date` | بله | — | — |
| `amount_irr` | `bigint` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, plan_id, slot_key)`، `(workspace_id, entry_id)`

شاخص‌های پیشنهادی `(workspace_id, state, due_on)`

## ۴. وظایف و تقویم

الگوی تکرار روز اصلی را نگه می‌دارد. تغییر یک نوبت به رخدادهای بعدی سرایت نمی‌کند.

### قاعدهٔ تکرار · `recurrence`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

فاصله مثبت، روز اصلی ماه ۱ تا ۳۱. پیش‌فرض آخرین روز معتبر و امکان انتخاب رد نوبت برای هر برنامه.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `calendar` | `text` | بله | — | — |
| `frequency` | `text` | بله | — | — |
| `interval_n` | `integer` | بله | — | — |
| `anchor_date` | `date` | بله | — | — |
| `anchor_day` | `integer` | خیر | — | — |
| `local_time` | `time` | خیر | — | — |
| `time_zone` | `text` | بله | — | — |
| `month_policy` | `text` | بله | — | — |
| `weekdays` | `jsonb` | خیر | — | — |
| `ends_on` | `date` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی ندارد

### کار یا زیرکار · `task`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

زیرکار بدون چرخه، ساعت نیازمند تاریخ و منطقه است. وضعیت یک نوبت تکراری از الگوی کار جداست.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `parent_id` | `uuid` | خیر | `task` · `0..1` | `0..*` |
| `project_id` | `uuid` | خیر، از تکمیل دامنه | `project` · `0..1` | `0..*` |
| `rule_id` | `uuid` | خیر | `recurrence` · `0..1` | `0..*` |
| `title` | `text` | بله | — | — |
| `priority` | `integer` | بله | — | — |
| `estimate_min` | `integer` | خیر | — | — |
| `due_date` | `date` | خیر | — | — |
| `due_time` | `time` | خیر | — | — |
| `time_zone` | `text` | خیر | — | — |
| `splittable` | `boolean` | بله | — | — |
| `state` | `text` | بله | — | — |
| `completed_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, state, due_date)`، `(workspace_id, parent_id)`، `(workspace_id, project_id)`، `(workspace_id, rule_id)`

### نسخهٔ تقویم · `calendar_state`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

یک شمارنده در هر فضا برای تغییرات مؤثر بر زمان‌بندی. قبل از اعمال پیشنهاد دوباره بررسی شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..1` |
| `id` | `uuid` | بله | — | — |
| `schedule_version` | `bigint` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id)`

شاخص‌های پیشنهادی ندارد

### نوبت کار · `occurrence`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

کلید از نوبت اصلی تولید شود و با جابه‌جایی تغییر نکند. برای کار بدون تکرار مقدار ثابت once است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `task_id` | `uuid` | بله | `task` · `1` | `0..*` |
| `slot_key` | `text` | بله | — | — |
| `planned_date` | `date` | خیر | — | — |
| `planned_time` | `time` | خیر | — | — |
| `time_zone` | `text` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `completed_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, task_id, slot_key)`

شاخص‌های پیشنهادی `(workspace_id, planned_date, state)`

### بازه یا قرار · `calendar_block`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

پایان بعد از شروع است. قرار مستقل می‌تواند نوبت کار نداشته باشد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `occurrence_id` | `uuid` | خیر | `occurrence` · `0..1` | `0..*` |
| `title` | `text` | بله | — | — |
| `start_at` | `timestamptz` | بله | — | — |
| `end_at` | `timestamptz` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `locked` | `boolean` | بله | — | — |
| `status` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, start_at, end_at)`، `(workspace_id, occurrence_id)`

### بازهٔ آزاد معمول · `availability`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

در صورت عبور از نیمه‌شب به دو بازه تفکیک شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `weekday` | `integer` | بله | — | — |
| `from_time` | `time` | بله | — | — |
| `to_time` | `time` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, weekday, from_time)`

### پیشنهاد برنامه‌ریزی · `proposal`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

نسخهٔ تقویم از شمارندهٔ دامنه است. پیش از اجرا بازه‌ها مجدداً بررسی شوند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `base_calendar_version` | `bigint` | بله | — | — |
| `from_date` | `date` | بله | — | — |
| `to_date` | `date` | بله | — | — |
| `unplaced_min` | `integer` | بله | — | — |
| `state` | `text` | بله | — | — |
| `confirmed_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, state, from_date)`

### تغییر پیشنهادی · `proposed_move`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

دست‌کم یکی از نوبت یا بلوک معلوم باشد. هر دو باید مربوط به یک کار باشند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `proposal_id` | `uuid` | بله | `proposal` · `1` | `0..*` |
| `occurrence_id` | `uuid` | خیر | `occurrence` · `0..1` | `0..*` |
| `block_id` | `uuid` | خیر | `calendar_block` · `0..1` | `0..*` |
| `expected_version` | `bigint` | خیر | — | — |
| `proposed_start` | `timestamptz` | خیر | — | — |
| `proposed_end` | `timestamptz` | خیر | — | — |
| `action` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, proposal_id)`، `(workspace_id, block_id)`، `(workspace_id, occurrence_id)`

### هزینهٔ پیش‌بینی‌شده · `planned_cost`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

انجام کار به معنی پرداخت نیست. فقط سند قطعی در گزارش هزینه می‌آید.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `occurrence_id` | `uuid` | بله | `occurrence` · `1` | `0..*` |
| `estimate_irr` | `bigint` | بله | — | — |
| `category_id` | `uuid` | خیر | `category` · `0..1` | `0..*` |
| `actual_entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..1` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, actual_entry_id)`

شاخص‌های پیشنهادی `(workspace_id, occurrence_id)`، `(workspace_id, category_id)`

### برچسب · `tag`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

نام یکسان با نویسه‌های فارسی و عربی به یک کلید استاندارد تبدیل شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `label` | `text` | بله | — | — |
| `normalized` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, normalized)`

شاخص‌های پیشنهادی ندارد

### برچسب کار · `task_tag`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

هر برچسب فقط یک بار روی یک کار قرار می‌گیرد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `task_id` | `uuid` | بله | `task` · `1` | `0..*` |
| `tag_id` | `uuid` | بله | `tag` · `1` | `0..*` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, task_id, tag_id)`

شاخص‌های پیشنهادی `(workspace_id, tag_id)`

## ۵. پروژه، هدف و ژورنال

هدف، پروژه، عادت و یادداشت مستقل از نمایش کارت‌های خانه‌اند.

### پروژهٔ شخصی · `project`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

پایان پروژه نباید پیش از شروع آن باشد. بایگانی، کارهای وابسته را حذف نمی‌کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `title` | `text` | بله | — | — |
| `starts_on` | `date` | خیر | — | — |
| `due_on` | `date` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, state, due_on)`

### هدف · `goal`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

هدف پس‌انداز، مبلغ را فقط از ماژول مالی می‌گیرد. یک هدف دو مبنای پیشرفت ندارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `project_id` | `uuid` | خیر | `project` · `0..1` | `0..*` |
| `title` | `text` | بله | — | — |
| `metric` | `text` | بله | — | — |
| `target` | `numeric(20,6)` | خیر | — | — |
| `unit` | `text` | خیر | — | — |
| `due_on` | `date` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, project_id)`، `(workspace_id, state, due_on)`

### پیشرفت دستی · `goal_progress`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

برای هدف دستی است. تکمیل خودکار با افزایش دستی یک فعالیت جمع نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `goal_id` | `uuid` | بله | `goal` · `1` | `0..*` |
| `delta` | `numeric(20,6)` | بله | — | — |
| `logged_at` | `timestamptz` | بله | — | — |
| `memo` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, goal_id, logged_at)`

### عادت · `habit`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

حالت یک‌بار در روز یا شمارشی. هدف هر نوبت مثبت باشد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `goal_id` | `uuid` | خیر | `goal` · `0..1` | `0..*` |
| `rule_id` | `uuid` | بله | `recurrence` · `1` | `0..*` |
| `title` | `text` | بله | — | — |
| `target` | `numeric(20,6)` | بله | — | — |
| `unit` | `text` | بله | — | — |
| `mode` | `text` | بله | — | — |
| `status` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, goal_id)`، `(workspace_id, rule_id)`

### انجام عادت · `habit_log`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

برای یک بار در روز کلید ثابت و برای شمارش مستقل شناسهٔ هر عمل استفاده شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `habit_id` | `uuid` | بله | `habit` · `1` | `0..*` |
| `local_date` | `date` | بله | — | — |
| `slot_key` | `text` | بله | — | — |
| `value` | `numeric(20,6)` | بله | — | — |
| `occurred_at` | `timestamptz` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, habit_id, local_date, slot_key)`

شاخص‌های پیشنهادی ندارد

### تمرکز و ثبت زمان · `focus_session`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

زمان فعال از فاصلهٔ شروع تا پایان منهای مکث‌ها محاسبه می‌شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `task_id` | `uuid` | خیر | `task` · `0..1` | `0..*` |
| `project_id` | `uuid` | خیر | `project` · `0..1` | `0..*` |
| `started_at` | `timestamptz` | بله | — | — |
| `stopped_at` | `timestamptz` | خیر | — | — |
| `paused_sec` | `integer` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, task_id, started_at)`، `(workspace_id, project_id, started_at)`

### یادداشت یا ژورنال · `note`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

با روشن بودن همگام‌سازی هر دو نوع به حساب می‌روند. متن متعارض خودکار از بین نرود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `project_id` | `uuid` | خیر | `project` · `0..1` | `0..*` |
| `kind` | `text` | بله | — | — |
| `title` | `text` | خیر | — | — |
| `body` | `text` | بله | — | — |
| `journal_date` | `date` | خیر | — | — |
| `mood` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, kind, journal_date)`، `(workspace_id, project_id)`

### مورد چک‌لیست · `checklist_item`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

انجام یک مورد روی متن یادداشت و ردیف‌های دیگر اثر ندارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `note_id` | `uuid` | بله | `note` · `1` | `0..*` |
| `label` | `text` | بله | — | — |
| `position` | `integer` | بله | — | — |
| `checked` | `boolean` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, note_id, position)`

### برچسب یادداشت · `note_tag`

محلی و قابل همگام‌سازی · تکمیل دامنه · کلید اصلی `workspace_id, id`

پیوند به برچسب موجود همان فضا. لغو پیوند یادداشت را حذف نمی‌کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `note_id` | `uuid` | بله | `note` · `1` | `0..*` |
| `tag_id` | `uuid` | بله | `tag` · `1` | `0..*` |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, note_id, tag_id)`

شاخص‌های پیشنهادی `(workspace_id, tag_id)`

## ۶. دستیار و حافظه

هر ورودی به چند مورد قابل تأیید تفکیک می‌شود. اصلاح یک مورد سایر موارد را عوض نمی‌کند.

### گفت‌وگو · `conversation`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

زمینهٔ فعال از نگهداری دائمی سابقه جداست.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `channel` | `text` | بله | — | — |
| `locale` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `expires_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, channel, state)`

### ورودی دستیار · `capture`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

متن لازم به میزان کمینه. صوت و متن خام پیامک در این ردیف قرار نمی‌گیرند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `conversation_id` | `uuid` | بله | `conversation` · `1` | `0..*` |
| `client_ref` | `uuid` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `captured_at` | `timestamptz` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `text_excerpt` | `text` | خیر | — | — |
| `expires_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, client_ref)`

شاخص‌های پیشنهادی `(workspace_id, conversation_id, captured_at)`

### پیش‌نویس هر دستور · `draft_item`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

نسخه مستقل هر ردیف. دادهٔ پراکندهٔ پیش‌نویس با قرارداد هر نوع اعتبارسنجی شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `capture_id` | `uuid` | بله | `capture` · `1` | `0..*` |
| `position` | `integer` | بله | — | — |
| `intent` | `text` | بله | — | — |
| `payload` | `jsonb` | بله | — | — |
| `missing` | `jsonb` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, capture_id, position)`

شاخص‌های پیشنهادی `(workspace_id, state, updated_at)`

### مصرف تأیید · `draft_use`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

هر ردیف یک بار. مرجع نتیجهٔ منطقی برای فرمان گروهی می‌تواند شناسهٔ مجموعهٔ نتیجه باشد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `item_id` | `uuid` | بله | `draft_item` · `1` | `0..1` |
| `approved_version` | `bigint` | بله | — | — |
| `operation_id` | `uuid` | بله | — | — |
| `result_kind` | `text` | بله | — | — |
| `result_id` | `uuid` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, item_id)`

شاخص‌های پیشنهادی `(workspace_id, operation_id)`

### حافظه و نام مستعار · `memory_rule`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

هدف متناسب با نوع انتخاب شود. تغییر یک فیلد بدون اجازه به قاعدهٔ ماندگار تبدیل نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `phrase` | `text` | بله | — | — |
| `normalized` | `text` | بله | — | — |
| `target_account_id` | `uuid` | خیر | `ledger_account` · `0..1` | `0..*` |
| `target_person_id` | `uuid` | خیر | `person` · `0..1` | `0..*` |
| `target_category_id` | `uuid` | خیر | `category` · `0..1` | `0..*` |
| `settings` | `jsonb` | خیر | — | — |
| `approved_at` | `timestamptz` | بله | — | — |
| `enabled` | `boolean` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, kind, normalized)`

شاخص‌های پیشنهادی `(workspace_id, target_account_id)`، `(workspace_id, target_person_id)`، `(workspace_id, target_category_id)`

### شخصیت دستیار · `assistant_style`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

یک ردیف در هر فضا. لحن، مجوز یا محاسبه را تغییر نمی‌دهد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..1` |
| `id` | `uuid` | بله | — | — |
| `nickname` | `text` | خیر | — | — |
| `tone` | `text` | بله | — | — |
| `verbosity` | `text` | بله | — | — |
| `emoji_level` | `integer` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id)`

شاخص‌های پیشنهادی ندارد

### صدای معوق · `pending_audio`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

تنها با انتخاب کاربر. پروندهٔ صوت محلی با پایان نیاز پاک شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `capture_id` | `uuid` | بله | `capture` · `1` | `0..1` |
| `storage_ref` | `text` | بله | — | — |
| `consent_at` | `timestamptz` | بله | — | — |
| `expires_at` | `timestamptz` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, capture_id)`

شاخص‌های پیشنهادی ندارد

### پیوست تأییدشده · `attachment`

محلی و قابل همگام‌سازی · فاز بعد، فایل · کلید اصلی `workspace_id, id`

فقط فاز بعد. سیاست نگهداری اصل و همگام‌سازی محتوا باید پیش از فعال شدن تعیین شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `capture_id` | `uuid` | بله | `capture` · `1` | `0..*` |
| `entry_id` | `uuid` | خیر | `entry` · `0..1` | `0..*` |
| `content_type` | `text` | بله | — | — |
| `object_ref` | `text` | بله | — | — |
| `expires_at` | `timestamptz` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, capture_id)`، `(workspace_id, entry_id)`

## ۷. اعلان و همگام‌سازی

کارهای محلی، رسید سمت سرور و پیام خروجی مسئولیت‌های جدا دارند.

### تعریف یادآوری · `reminder`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

حداکثر یک هدف. بدون هدف یعنی مستقل. هر تغییر زمان نسخهٔ جدید می‌گیرد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `occurrence_id` | `uuid` | خیر | `occurrence` · `0..1` | `0..*` |
| `block_id` | `uuid` | خیر | `calendar_block` · `0..1` | `0..*` |
| `installment_id` | `uuid` | خیر | `installment` · `0..1` | `0..*` |
| `cheque_id` | `uuid` | خیر، از تکمیل دامنه | `cheque` · `0..1` | `0..*` |
| `due_id` | `uuid` | خیر، از تکمیل دامنه | `payment_due` · `0..1` | `0..*` |
| `title` | `text` | بله | — | — |
| `trigger_at` | `timestamptz` | بله | — | — |
| `time_zone` | `text` | بله | — | — |
| `channel` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, state, trigger_at)`، `(workspace_id, occurrence_id)`، `(workspace_id, installment_id)`، `(workspace_id, block_id)`، `(workspace_id, cheque_id)`، `(workspace_id, due_id)`

### هشدار همین دستگاه · `local_alarm`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

بازسازی از تعریف فعلی پس از تغییر مجوز، ساعت یا راه‌اندازی دوباره.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `reminder_id` | `uuid` | بله | `reminder` · `1` | `0..1` |
| `due_at` | `timestamptz` | بله | — | — |
| `reminder_version` | `bigint` | بله | — | — |
| `os_ref` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, reminder_id)`

شاخص‌های پیشنهادی `(workspace_id, state, due_at)`

### ارسال یا اعلان ماندگار · `cloud_job`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

صف خروجی سرور. پیام بیرونی پس از ثبت نهایی ارسال شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `reminder_id` | `uuid` | خیر | `reminder` · `0..1` | `0..*` |
| `dedup_key` | `text` | بله | — | — |
| `channel` | `text` | بله | — | — |
| `scheduled_at` | `timestamptz` | بله | — | — |
| `expected_version` | `bigint` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `attempts` | `integer` | بله | — | — |
| `lease_until` | `timestamptz` | خیر | — | — |
| `payload_ref` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, dedup_key)`

شاخص‌های پیشنهادی `(workspace_id, state, scheduled_at)`، `(workspace_id, reminder_id)`

### ورودی ربات · `bot_update`

فقط سرور، سراسری · مسیر پایه · کلید اصلی `id`

شناسهٔ رویداد و مصرف پیش‌نویس دو کنترل متفاوت‌اند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `bot_key` | `text` | بله | — | — |
| `update_id` | `bigint` | بله | — | — |
| `identity_id` | `uuid` | خیر | `identity` · `0..1` | `0..*` |
| `received_at` | `timestamptz` | بله | — | — |
| `state` | `text` | بله | — | — |
| `operation_id` | `uuid` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(bot_key, update_id)`

شاخص‌های پیشنهادی `(state, received_at)`، `(identity_id)`

### سر جریان · `sync_head`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

یک ردیف قفل‌شونده در فضای ابری. نسل پس از بازیابی عوض شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..1` |
| `id` | `uuid` | بله | — | — |
| `epoch` | `uuid` | بله | — | — |
| `revision` | `bigint` | بله | — | — |
| `min_revision` | `bigint` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id)`

شاخص‌های پیشنهادی ندارد

### رسید فرمان · `receipt`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

محتوای متفاوت با همان کلید رد شود. نتیجهٔ پایدار از اجرای دوباره جلوگیری می‌کند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `operation_id` | `uuid` | بله | — | — |
| `member_id` | `uuid` | بله | `membership` · `1` | `0..*` |
| `digest` | `text` | بله | — | — |
| `status` | `text` | بله | — | — |
| `result` | `jsonb` | بله | — | — |
| `accepted_revision` | `bigint` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, operation_id)`

شاخص‌های پیشنهادی `(workspace_id, member_id, created_at)`

### بستهٔ تغییر · `change_batch`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

ستون تغییرات بستهٔ نسخه‌دار همراه حذف‌ها است. هر فرمان موفق یک بسته دارد. نگهداری رسید از تاریخچه مستقل است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `receipt_id` | `uuid` | بله | `receipt` · `1` | `0..1` |
| `epoch` | `uuid` | بله | — | — |
| `revision` | `bigint` | بله | — | — |
| `schema_version` | `integer` | بله | — | — |
| `changes` | `jsonb` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, epoch, revision)`، `(workspace_id, receipt_id)`

شاخص‌های پیشنهادی ندارد

### وضعیت دریافت دستگاه · `device_cursor`

فقط سرور، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

کاربر دستگاه باید همان عضو مجاز باشد. پیشرفت سرور از تأیید دریافت گرفته می‌شود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `device_id` | `uuid` | بله | `device` · `1` | `0..*` |
| `member_id` | `uuid` | بله | `membership` · `1` | `0..*` |
| `epoch` | `uuid` | بله | — | — |
| `last_applied` | `bigint` | بله | — | — |
| `acknowledged_at` | `timestamptz` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, device_id)`

شاخص‌های پیشنهادی `(device_id)`، `(workspace_id, member_id)`

### وضعیت نسخهٔ محلی · `replica_state`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

برای هر فضا روی هر نصب یک ردیف. همراه اِعمال کامل صفحه جلو می‌رود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..1` |
| `id` | `uuid` | بله | — | — |
| `epoch` | `uuid` | خیر | — | — |
| `applied_revision` | `bigint` | بله | — | — |
| `schema_version` | `integer` | بله | — | — |
| `last_sync_at` | `timestamptz` | خیر | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id)`

شاخص‌های پیشنهادی ندارد

### صف خروجی دستگاه · `pending_command`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

قبل از اولین ارسال پایدار شود. والد وابسته پیش از تعیین تکلیف فرزند پاک نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `operation_id` | `uuid` | بله | — | — |
| `depends_on_id` | `uuid` | خیر | `pending_command` · `0..1` | `0..*` |
| `base_version` | `bigint` | خیر | — | — |
| `kind` | `text` | بله | — | — |
| `payload` | `jsonb` | بله | — | — |
| `status` | `text` | بله | — | — |
| `next_try_at` | `timestamptz` | خیر | — | — |
| `attempts` | `integer` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, operation_id)`

شاخص‌های پیشنهادی `(workspace_id, status, next_try_at)`، `(workspace_id, depends_on_id)`

### تعارض محلی · `conflict`

فقط روی دستگاه، وابسته به فضا · مسیر پایه · کلید اصلی `workspace_id, id`

تا تصمیم کاربر تفاوت‌ها حفظ شود. اصلاح جدید شناسهٔ جدید دارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `command_id` | `uuid` | بله | `pending_command` · `1` | `0..1` |
| `server_version` | `bigint` | خیر | — | — |
| `proposed` | `jsonb` | بله | — | — |
| `current_value` | `jsonb` | بله | — | — |
| `state` | `text` | بله | — | — |
| `resolution_op` | `uuid` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(workspace_id, command_id)`

شاخص‌های پیشنهادی `(workspace_id, state, created_at)`

### تاریخچهٔ تغییر کاربر · `action_history`

محلی و قابل همگام‌سازی · مسیر پایه · کلید اصلی `workspace_id, id`

مرجع منطقی. برای برگشت سند مالی از فرمان جبرانی استفاده شود. محتوای خام نگهداری نشود.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `workspace_id` | `uuid` | بله | `workspace` · `1` | `0..*` |
| `id` | `uuid` | بله | — | — |
| `operation_id` | `uuid` | بله | — | — |
| `target_kind` | `text` | بله | — | — |
| `target_id` | `uuid` | بله | — | — |
| `effect` | `text` | بله | — | — |
| `undo_ref` | `uuid` | خیر | — | — |
| `occurred_at` | `timestamptz` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |
| `version` | `bigint` | بله | — | — |
| `updated_at` | `timestamptz` | بله | — | — |
| `deleted_at` | `timestamptz` | خیر | — | — |

یکتایی افزون بر کلید اصلی ندارد

شاخص‌های پیشنهادی `(workspace_id, target_kind, target_id)`، `(workspace_id, operation_id)`

## ۸. اشتراک و قابلیت‌ها

خریدار اشتراک یک کاربر است. دفتر شخصی او با صورتحساب سرویس مخلوط نمی‌شود.

### نسخهٔ پلن · `plan`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

طرح منتشرشده نسخه‌دار است. قیمت و سقف نهایی هنوز تعیین نشده‌اند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `code` | `text` | بله | — | — |
| `edition` | `integer` | بله | — | — |
| `title` | `text` | بله | — | — |
| `state` | `text` | بله | — | — |
| `valid_from` | `timestamptz` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(code, edition)`

شاخص‌های پیشنهادی ندارد

### قابلیت · `feature`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

نمایش دلخواه کاربر با مجاز بودن قابلیت فرق دارد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `code` | `text` | بله | — | — |
| `title` | `text` | بله | — | — |
| `unit` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(code)`

شاخص‌های پیشنهادی ندارد

### حق استفاده در پلن · `plan_feature`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

نبود سقف با سقف صفر متفاوت است.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `plan_id` | `uuid` | بله | `plan` · `1` | `0..*` |
| `feature_id` | `uuid` | بله | `feature` · `1` | `0..*` |
| `enabled` | `boolean` | بله | — | — |
| `limit_value` | `bigint` | خیر | — | — |
| `window_kind` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(plan_id, feature_id)`

شاخص‌های پیشنهادی `(feature_id)`

### اشتراک کاربر · `subscription`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

اشتراک کاربر برای همهٔ دستگاه‌ها و تلگرام متصل به حساب است. یک پلن پایهٔ مؤثر در هر لحظه. تغییر پلن سابقهٔ قبلی را بازنویسی نکند.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `user_id` | `uuid` | بله | `app_user` · `1` | `0..*` |
| `plan_id` | `uuid` | بله | `plan` · `1` | `0..*` |
| `starts_at` | `timestamptz` | بله | — | — |
| `ends_at` | `timestamptz` | خیر | — | — |
| `status` | `text` | بله | — | — |
| `provider` | `text` | بله | — | — |
| `external_ref` | `text` | خیر | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(provider, external_ref)`

شاخص‌های پیشنهادی `(user_id, status)`، `(plan_id)`

### رویداد تجاری · `billing_event`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

دریافت دوبارهٔ رویداد تمدید، حق استفاده را دو بار افزایش نمی‌دهد.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `subscription_id` | `uuid` | بله | `subscription` · `1` | `0..*` |
| `provider` | `text` | بله | — | — |
| `event_key` | `text` | بله | — | — |
| `kind` | `text` | بله | — | — |
| `amount_irr` | `bigint` | خیر | — | — |
| `happened_at` | `timestamptz` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(provider, event_key)`

شاخص‌های پیشنهادی `(subscription_id, happened_at)`

### مصرف سهمیه · `usage_event`

فقط سرور، سراسری · آمادگی تجاری · کلید اصلی `id`

مقدار مثبت، رزرو و قطعی‌سازی یک مصرف یا آزادسازی در شکست. مبلغ اشتراک از دفتر شخصی جداست.

| نام ستون | نوع | الزام | مقصد و تعداد والد | فرزند برای هر والد |
|---|---|---|---|---|
| `id` | `uuid` | بله | — | — |
| `subscription_id` | `uuid` | بله | `subscription` · `1` | `0..*` |
| `feature_id` | `uuid` | بله | `feature` · `1` | `0..*` |
| `operation_id` | `uuid` | بله | — | — |
| `units` | `bigint` | بله | — | — |
| `period_start` | `timestamptz` | بله | — | — |
| `state` | `text` | بله | — | — |
| `created_at` | `timestamptz` | بله | — | — |

یکتایی افزون بر کلید اصلی `(subscription_id, feature_id, operation_id)`

شاخص‌های پیشنهادی `(subscription_id, feature_id, period_start)`، `(feature_id)`

