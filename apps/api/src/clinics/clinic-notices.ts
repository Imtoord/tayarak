/**
 * What a clinic booking tells people (docs/production/CLINICS.md). Its own file with no imports: the push worker reads it,
 * and importing the clinic module from there would close an import cycle. A title never holds a name, a doctor or a
 * specialty: a phone that lies on a table must not say who is ill.
 */
export const clinicNoticeTitles: Record<string, string> = {
  // To the customer who booked in the app.
  CLINIC_CONFIRMED: 'العيادة أكّدت الحجز',
  CLINIC_TODAY: 'حجز الدكتور النهارده • تابع الدور من هنا',
  CLINIC_LATE: 'الدكتور متأخر النهارده • شوف الميعاد الجديد',
  CLINIC_ON_TIME: 'الدكتور مش متأخر • ارجع بص على الدور',
  CLINIC_TURN_NEAR: 'الدور قرّب • جهّز نفسك',
  CLINIC_NO_SHOW: 'الدور اتنادى ومحدش رد • كلّم العيادة لو انت قريب',
  CLINIC_VISIT_CHANGED: 'العيادة عدّلت نوع الزيارة • شوف السعر',
  CLINIC_CLOSED: 'العيادة قفلت اليوم ده • اختار يوم تاني',
  CLINIC_CANCELLED: 'العيادة لغت الحجز • شوف التفاصيل',
  CLINIC_RESTORED: 'الحجز رجع تاني بنفس الدور',
  CLINIC_COMPLAINT_ANSWERED: 'طيارك ردّت على شكوتك',
  // To the people who work at the clinic.
  CLINIC_NEW_BOOKING: 'حجز جديد من طيارك',
  CLINIC_BOOKING_MOVED: 'مريض أجّل حجزه ليوم تاني',
  CLINIC_BOOKING_CANCELLED: 'مريض لغى حجزه',
};
/** Where a press on the alert opens the portal. The customer's app finds the booking by its id. */
export const clinicNoticePage = (kind: string) => kind === 'CLINIC_NEW_BOOKING' || kind.startsWith('CLINIC_BOOKING_') ? '/clinic' : undefined;
