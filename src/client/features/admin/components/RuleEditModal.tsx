import { getRuleDateChecks } from '../../../shared/utils/vaccine/dateWarnings';
import { buildDoseLabeler } from '../../../shared/utils/vaccine/rulePresentation';
import { beInputToIso, isoToBeInput } from '../../../shared/utils/vaccine/birthWindow';
import { fetchApi } from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { useAuth } from '../../../shared/contexts/AuthContext';
import { useEffect, useRef, useState } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { useBlocker } from 'react-router-dom';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../shared/components/ui/dialog';
import { Button } from '../../../shared/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '../../../shared/components/ui/form';
import { Input } from '../../../shared/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/components/ui/select';
import { Switch } from '../../../shared/components/ui/switch';
import type { VaccineRule } from '../../../shared/utils/vaccine/ruleEngine';

// Issue #148: same column-name rule as the server's structural validation (VaccineRules.js)
const COLUMN_NAME_RE = /^[a-z][a-z0-9_]*_date$/;
const columnName = z
  .string()
  .trim()
  .min(1, 'ห้ามเว้นว่าง')
  .regex(COLUMN_NAME_RE, 'ชื่อคอลัมน์ต้องเป็นตัวพิมพ์เล็ก ลงท้ายด้วย _date เช่น mmr1_date');

const ruleSchema = z
  .object({
    date_checks: z.object({
      before_birth: z.boolean(),
      allow_on_birth: z.boolean(),
      same_day_pairs: z.array(
        z.object({ field: z.string().min(1), other_field: z.string().min(1) }),
      ),
      ordered_pairs: z.array(
        z.object({ field: z.string().min(1), other_field: z.string().min(1) }),
      ),
    }),
    display_name: z.string().trim().min(1, 'กรุณาระบุชื่อแสดงผล'),
    vaccine_group: z.string().trim().min(1, 'กรุณาระบุกลุ่มวัคซีน (เช่น BCG, HBV)'),
    hdc_code: z.string().optional(),
    view_type: z.number().min(1).max(2),
    logic_type: z.enum(['ALL', 'ANY', 'BRANCH']),
    required_fields: z.array(z.object({ value: columnName })).min(1, 'ต้องมีฟิลด์บังคับอย่างน้อย 1 ฟิลด์'),
    branch_alt_fields: z.array(z.object({ value: columnName })).optional(),
    is_active: z.boolean(),
    is_required_for_v2: z.boolean(),
    target_age_months: z
      .number()
      .int('อายุเป้าหมายต้องเป็นจำนวนเต็ม')
      .min(0, 'อายุเป้าหมายต้องไม่ติดลบ')
      .nullable()
      .optional(),
    note: z.string().optional(),
    // Issue #121: Birth Window กรอกเป็น พ.ศ. วว/ดด/ปปปป ว่าง = ไม่จำกัด (backend ตรวจซ้ำและเป็นผู้ตัดสิน)
    born_on_or_after: z.string(),
    born_before: z.string(),
  })
  .superRefine((data, ctx) => {
    const start = beInputToIso(data.born_on_or_after);
    const end = beInputToIso(data.born_before);
    if (start === null)
      ctx.addIssue({
        code: 'custom',
        path: ['born_on_or_after'],
        message: 'กรุณากรอกวันที่จริงในรูป วว/ดด/ปปปป (พ.ศ.) หรือเว้นว่าง',
      });
    if (end === null)
      ctx.addIssue({
        code: 'custom',
        path: ['born_before'],
        message: 'กรุณากรอกวันที่จริงในรูป วว/ดด/ปปปป (พ.ศ.) หรือเว้นว่าง',
      });
    if (start && end && start >= end)
      ctx.addIssue({
        code: 'custom',
        path: ['born_before'],
        message: '"เกิดก่อน" ต้องอยู่หลัง "เกิดตั้งแต่"',
      });
  })
  .refine(
    (data) => {
      if (data.logic_type === 'BRANCH') {
        return data.branch_alt_fields && data.branch_alt_fields.length > 0;
      }
      return true;
    },
    {
      message: 'ต้องระบุฟิลด์ทางเลือกสำหรับเงื่อนไขแบบ BRANCH',
      path: ['branch_alt_fields'],
    },
  );

type RuleFormValues = z.infer<typeof ruleSchema>;

interface RuleEditModalProps {
  allRules: VaccineRule[];
  rule: VaccineRule | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (updatedRule: VaccineRule) => void;
  /** Issue #148: not yet stored — a blank form, or an addition reopened before Batch Save. Defaults to !rule. */
  isNewRule?: boolean;
  // Fallbacks for new rule creation
  fiscalYear: number;
  ageGroup: string;
}

export function RuleEditModal({
  rule,
  allRules,
  isOpen,
  onClose,
  onSave,
  fiscalYear,
  ageGroup,
  isNewRule,
}: RuleEditModalProps) {
  const form = useForm<RuleFormValues>({
    resolver: zodResolver(ruleSchema),
    defaultValues: {
      date_checks: {
        before_birth: true,
        allow_on_birth: false,
        same_day_pairs: [],
        ordered_pairs: [],
      },
      display_name: '',
      vaccine_group: '',
      hdc_code: '',
      view_type: 1,
      logic_type: 'ALL',
      required_fields: [],
      branch_alt_fields: [],
      is_active: true,
      is_required_for_v2: true,
      target_age_months: null,
      note: '',
      born_on_or_after: '',
      born_before: '',
    },
  });

  const {
    fields: requiredFields,
    append: appendRequired,
    remove: removeRequired,
  } = useFieldArray({
    name: 'required_fields',
    control: form.control,
  });

  const {
    fields: branchFields,
    append: appendBranch,
    remove: removeBranch,
  } = useFieldArray({
    name: 'branch_alt_fields',
    control: form.control,
  });

  const sameDay = useFieldArray({ control: form.control, name: 'date_checks.same_day_pairs' });
  const ordered = useFieldArray({ control: form.control, name: 'date_checks.ordered_pairs' });
  const { replace: replaceSameDay } = sameDay;
  const { replace: replaceOrdered } = ordered;
  const currentFields = [
    ...form.watch('required_fields'),
    ...(form.watch('branch_alt_fields') || []),
  ].map((f) => f.value);
  const dateOptions = [
    ...new Set([
      ...allRules.flatMap((r) => [...r.required_fields, ...(r.branch_alt_fields || [])]),
      ...currentFields,
    ]),
  ]
    .filter(Boolean)
    .sort();
  // Issue #130: ป้ายชื่อเข็มเดียวกับข้อสังเกตวันที่ (display_name ของ rule คอลัมน์เดียว หรือป้ายตามคอลัมน์)
  const doseLabel = buildDoseLabeler(allRules);
  const dateOptionLabel = (value: string) => {
    const label = doseLabel(value);
    return label === value ? value : `${label} (${value})`;
  };

  // ขอคู่เข็มที่ถูกต้องจาก backend (แหล่งเดียว TARGET_AGE_MONTHS_BY_FIELD — ตรรกะเดียวกับตอน seed)
  // ปุ่มแนะนำแสดงเฉพาะ admin / superadmin
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const [suggesting, setSuggesting] = useState(false);
  const handleSuggestPairs = async () => {
    const values = form.getValues();
    const required = values.required_fields.map((f) => f.value.trim()).filter(Boolean);
    if (required.length === 0) {
      toast.error('กรอก "ฟิลด์บังคับ" ก่อนจึงจะแนะนำคู่เข็มได้');
      return;
    }
    try {
      setSuggesting(true);
      const draft = {
        rule_id: rule?.rule_id || 'draft',
        age_group: rule?.age_group || ageGroup,
        required_fields: required,
        branch_alt_fields: (values.branch_alt_fields || [])
          .map((f) => f.value.trim())
          .filter(Boolean),
      };
      // ตัดสำเนาเก่าของ rule ตัวเองออกจาก peers — ใช้เฉพาะฟิลด์ที่ admin พิมพ์ไว้ตอนนี้
      const peers = allRules.filter((r) => r.rule_id !== draft.rule_id);
      const res = await fetchApi('suggestRuleDateChecks', { rules: [draft, ...peers] });
      const suggestion = res.data?.suggestions?.[0]?.date_checks;
      if (!suggestion) throw new Error('ไม่ได้รับคำแนะนำจากระบบ');
      form.setValue('date_checks.same_day_pairs', suggestion.same_day_pairs, { shouldDirty: true });
      form.setValue('date_checks.ordered_pairs', suggestion.ordered_pairs, { shouldDirty: true });
      toast.success('เติมคู่เข็มตามค่าเริ่มต้นแล้ว กรุณาตรวจทานก่อนบันทึก');
    } catch (err) {
      toast.error(errorMessage(err, 'แนะนำคู่เข็มไม่สำเร็จ'));
    } finally {
      setSuggesting(false);
    }
  };

  const logicType = form.watch('logic_type');

  // Issue #148: new-rule mode. Target Age is prefilled from the backend default map and date checks
  // from the shared derivation for unconfigured rules; each follows the columns until the admin edits it.
  // A reopened addition keeps its saved values, so only a blank form is prefilled.
  const isNew = isNewRule ?? !rule;
  const [targetAgeEdited, setTargetAgeEdited] = useState(false);
  // A ref, not state: a pending prefill must see the edit in the very render the admin's click causes
  const dateChecksEdited = useRef(false);
  const enteredColumns = currentFields.map((f) => (f || '').trim()).filter(Boolean);
  const columnsKey = JSON.stringify([
    form.watch('required_fields').map((f) => (f.value || '').trim()),
    (form.watch('branch_alt_fields') || []).map((f) => (f.value || '').trim()),
  ]);
  const watchedTargetAge = form.watch('target_age_months');
  const isActive = form.watch('is_active');
  const peerColumns = new Set(
    allRules
      .filter((r) => r.rule_id !== rule?.rule_id)
      .flatMap((r) => [...r.required_fields, ...(r.branch_alt_fields || [])]),
  );
  const unusedColumns = isNew
    ? [...new Set(enteredColumns)].filter((f) => !peerColumns.has(f))
    : [];

  useEffect(() => {
    if (!isOpen || !isNew || targetAgeEdited) return;
    const [required, branch] = JSON.parse(columnsKey) as [string[], string[]];
    if (required.filter(Boolean).length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetchApi('suggestRuleTargetAges', {
          rules: [
            {
              rule_id: 'draft',
              required_fields: required.filter(Boolean),
              branch_alt_fields: branch.filter(Boolean),
            },
          ],
        });
        const suggested = res.data?.suggestions?.[0]?.target_age_months;
        if (!cancelled)
          form.setValue('target_age_months', typeof suggested === 'number' ? suggested : null);
      } catch {
        // no suggestion: the admin enters Target Age, which the form requires
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, isNew, targetAgeEdited, columnsKey, form]);

  useEffect(() => {
    if (!isOpen || !isNew || dateChecksEdited.current) return;
    const [required, branch] = JSON.parse(columnsKey) as [string[], string[]];
    const draft: VaccineRule = {
      rule_id: 'draft',
      fiscal_year: fiscalYear,
      age_group: ageGroup,
      view_type: 1,
      vaccine_group: '',
      display_name: '',
      hdc_code: '',
      logic_type: 'ALL',
      is_required_for_v2: true,
      is_active: isActive,
      required_fields: required.filter(Boolean),
      branch_alt_fields: branch.filter(Boolean),
      target_age_months: typeof watchedTargetAge === 'number' ? watchedTargetAge : undefined,
    };
    // pairs through the field-array API, so the rendered pairs and later edits stay in step
    const checks = getRuleDateChecks(draft, [...allRules, draft]);
    form.setValue('date_checks.before_birth', checks.before_birth);
    form.setValue('date_checks.allow_on_birth', checks.allow_on_birth);
    replaceSameDay(checks.same_day_pairs);
    replaceOrdered(checks.ordered_pairs);
  }, [
    isOpen,
    isNew,
    columnsKey,
    watchedTargetAge,
    isActive,
    allRules,
    fiscalYear,
    ageGroup,
    form,
    replaceSameDay,
    replaceOrdered,
  ]);
  // A button press or a changed value in the date-check section makes the section the admin's.
  const markDateChecksEdited = (event: React.SyntheticEvent) => {
    if (event.type === 'change' || (event.target as HTMLElement).closest('button'))
      dateChecksEdited.current = true;
  };

  useEffect(() => {
    if (isOpen) {
      if (rule) {
        form.reset({
          date_checks: getRuleDateChecks(rule, allRules),
          display_name: rule.display_name || '',
          vaccine_group: rule.vaccine_group || '',
          hdc_code: rule.hdc_code != null ? String(rule.hdc_code) : '',
          view_type: rule.view_type || 1,
          logic_type: (rule.logic_type as 'ALL' | 'ANY' | 'BRANCH') || 'ALL',
          required_fields: rule.required_fields?.map((f) => ({ value: f })) || [],
          branch_alt_fields: rule.branch_alt_fields?.map((f) => ({ value: f })) || [],
          is_active: rule.is_active ?? true,
          is_required_for_v2: rule.is_required_for_v2 ?? true,
          target_age_months: rule.target_age_months ?? null,
          note: rule.note || '',
          born_on_or_after: isoToBeInput(rule.born_on_or_after),
          born_before: isoToBeInput(rule.born_before),
        });
        setTargetAgeEdited(true);
        dateChecksEdited.current = true;
      } else {
        // Issue #148: a new rule starts blank, with one column input to fill
        form.reset({
          date_checks: {
            before_birth: true,
            allow_on_birth: false,
            same_day_pairs: [],
            ordered_pairs: [],
          },
          display_name: '',
          vaccine_group: '',
          hdc_code: '',
          view_type: 1,
          logic_type: 'ALL',
          required_fields: [{ value: '' }],
          branch_alt_fields: [],
          is_active: true,
          is_required_for_v2: true,
          target_age_months: null,
          note: '',
          born_on_or_after: '',
          born_before: '',
        });
        setTargetAgeEdited(false);
        dateChecksEdited.current = false;
      }
    }
  }, [rule, isOpen, form, allRules]);

  const isDirty = form.formState.isDirty;

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isOpen && isDirty && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm('คุณมีการพิมพ์แก้ไขค้างไว้ใน Popup ต้องการทิ้งการเปลี่ยนแปลงและเปลี่ยนหน้าหรือไม่?')) {
        blocker.proceed?.();
      } else {
        blocker.reset?.();
      }
    }
  }, [blocker]);

  // Prevent closing tab/window if popup is dirty
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isOpen && isDirty) {
        e.preventDefault();
        e.returnValue = ''; // Standard way to show browser prompt
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isOpen, isDirty]);

  const onSubmit = (data: RuleFormValues) => {
    const own = [...data.required_fields, ...(data.branch_alt_fields || [])].map((f) =>
      f.value.trim(),
    );
    for (const key of ['same_day_pairs', 'ordered_pairs'] as const) {
      const seen = new Set<string>();
      for (const pair of data.date_checks[key]) {
        const id =
          key === 'same_day_pairs'
            ? [pair.field, pair.other_field].sort().join('|')
            : `${pair.field}|${pair.other_field}`;
        if (
          pair.field === pair.other_field ||
          (!own.includes(pair.field) && !own.includes(pair.other_field)) ||
          seen.has(id)
        ) {
          form.setError('date_checks', {
            message: 'กรุณาเลือกคู่เข็มต่างกัน ไม่ซ้ำ และมีอย่างน้อยหนึ่งเข็มอยู่ในเกณฑ์นี้',
          });
          return;
        }
        seen.add(id);
      }
    }
    // Issue #80: ผลประเมินถูกคีย์ด้วย display_name — กฎ active สองตัวชื่อเดียวกันในมุมมองเดียวกัน
    // จะยุบรวมผลแต่นับซ้ำ ทำให้ coverage เกิน 100% ได้ (backend ปฏิเสธชุดเช่นนี้เสมอ
    // ตรวจตั้งแต่ฉบับร่างเพื่อไม่ให้ Batch Save ไปตกลงกลางทาง)
    if (data.is_active) {
      const duplicatePeer = allRules.find(
        (r) =>
          r.rule_id !== rule?.rule_id &&
          r.is_active !== false &&
          Number(r.view_type) === Number(data.view_type) &&
          (r.display_name || '').trim() === data.display_name.trim(),
      );
      if (duplicatePeer) {
        form.setError('display_name', {
          message: `ชื่อนี้ซ้ำกับกฎ "${duplicatePeer.display_name}" ที่เปิดใช้งานอยู่ในมุมมองเดียวกัน — ชื่อที่ใช้งานต้องไม่ซ้ำกันในมุมมองเดียวกัน`,
        });
        return;
      }
    }
    // Issue #148: a new rule has no field-default fallback, so a too-young child is a Pending Rule only with a Target Age
    if (isNew && (data.target_age_months === null || data.target_age_months === undefined)) {
      form.setError('target_age_months', { message: 'กรุณาระบุอายุเป้าหมายของเกณฑ์ใหม่' });
      return;
    }

    const updatedRule: VaccineRule = {
      ...(rule || {}),
      // UUID like seed and clone; the server starts its own lineage (metric_key = rule_id)
      rule_id: rule?.rule_id || crypto.randomUUID(),
      fiscal_year: rule?.fiscal_year || fiscalYear,
      age_group: rule?.age_group || ageGroup,

      date_checks: data.date_checks,
      display_name: data.display_name,
      vaccine_group: data.vaccine_group,
      hdc_code: data.hdc_code || '',
      view_type: data.view_type,
      logic_type: data.logic_type,
      required_fields: data.required_fields.map((f) => f.value.trim()),
      branch_alt_fields: data.branch_alt_fields?.map((f) => f.value.trim()) || [],
      is_active: data.is_active,
      is_required_for_v2: data.is_required_for_v2,
      target_age_months: data.target_age_months ?? undefined,
      note: data.note,
      // ผ่าน schema แล้วจึงไม่เป็น null — เก็บเป็น ค.ศ. yyyy-MM-dd หรือว่าง
      born_on_or_after: beInputToIso(data.born_on_or_after) ?? '',
      born_before: beInputToIso(data.born_before) ?? '',
    };

    onSave(updatedRule);
    toast.success(isNew ? 'สร้างเกณฑ์ใหม่ในหน่วยความจำแล้ว' : 'บันทึกการแก้ไขในหน่วยความจำแล้ว');
    onClose();
  };

  const handleClose = () => {
    if (form.formState.isDirty) {
      if (!window.confirm('คุณมีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก ต้องการยกเลิกและทิ้งการเปลี่ยนแปลงหรือไม่?')) {
        return;
      }
    }
    onClose();
  };

  const viewType = form.watch('view_type');

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto bg-white">
        <DialogHeader>
          <DialogTitle>{rule ? 'แก้ไขเกณฑ์วัคซีน' : 'สร้างเกณฑ์วัคซีนใหม่'}</DialogTitle>
          <DialogDescription>
            {rule
              ? `ปรับแต่งเงื่อนไขการตรวจสอบวัคซีนของ ${rule.vaccine_group}`
              : 'กำหนดเงื่อนไขการประเมินและรหัสที่ใช้ตรวจสอบสำหรับวัคซีนใหม่'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <FormField
              control={form.control}
              name="display_name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>ชื่อแสดงผล (Display Name)</FormLabel>
                  <FormControl>
                    <Input placeholder="เช่น วัคซีนรวม 4 เดือน" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-3 gap-4">
              <FormField
                control={form.control}
                name="vaccine_group"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>กลุ่มวัคซีน (Vaccine Group)</FormLabel>
                    <FormControl>
                      <Input placeholder="เช่น BCG, HBV, DTP" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="hdc_code"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>รหัส HDC (ถ้ามี)</FormLabel>
                    <FormControl>
                      <Input placeholder="เช่น 041, I11" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="target_age_months"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>อายุเป้าหมาย (เดือน)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        {...field}
                        onChange={(e) => {
                          setTargetAgeEdited(true);
                          field.onChange(e.target.value === '' ? null : Number(e.target.value));
                        }}
                        value={field.value ?? ''}
                      />
                    </FormControl>
                    <FormDescription>
                      {isNew
                        ? 'บังคับกรอกสำหรับเกณฑ์ใหม่ ระบบเติมค่าเริ่มต้นให้เมื่อรู้จักคอลัมน์ ตรวจทานหรือแก้ได้'
                        : "ไม่บังคับกรอก (ถ้าปล่อยว่าง: จะไม่มีสถานะ 'รอดำเนินการ' ถ้าไม่ได้ฉีดจะถือว่าขาดทันที)"}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="view_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>มุมมอง (View Type)</FormLabel>
                    <Select
                      onValueChange={(val) => field.onChange(Number(val))}
                      value={String(field.value)}
                    >
                      <FormControl>
                        <SelectTrigger className="bg-white">
                          <SelectValue placeholder="เลือกมุมมอง" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="1">View 1 (รายบุคคล)</SelectItem>
                        <SelectItem value="2">View 2 (Fully Immunized)</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="logic_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>ประเภทตรรกะ (Logic Type)</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger className="bg-white">
                          <SelectValue placeholder="เลือกประเภทตรรกะ" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="ALL">ALL (ต้องครบทุกเข็ม)</SelectItem>
                        <SelectItem value="ANY">ANY (แค่เข็มใดเข็มหนึ่ง)</SelectItem>
                        <SelectItem value="BRANCH">BRANCH (มีทางเลือกทดแทน)</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>วิธีการตรวจผ่าน</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2">
              <FormField
                control={form.control}
                name="is_active"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm bg-white">
                    <div className="space-y-0.5">
                      <FormLabel>สถานะใช้งาน</FormLabel>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />

              {viewType === 2 ? (
                <FormField
                  control={form.control}
                  name="is_required_for_v2"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm bg-white">
                      <div className="space-y-0.5">
                        <FormLabel>บังคับ View 2</FormLabel>
                      </div>
                      <FormControl>
                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                      </FormControl>
                    </FormItem>
                  )}
                />
              ) : (
                <div className="hidden"></div>
              )}
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <FormLabel>ฟิลด์บังคับ (Required Fields)</FormLabel>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => appendRequired({ value: '' })}
                  className="h-8 text-xs bg-white"
                >
                  <Plus className="w-3 h-3 mr-1" /> เพิ่มฟิลด์
                </Button>
              </div>
              <div className="space-y-2">
                {requiredFields.map((field, index) => (
                  <FormField
                    key={field.id}
                    control={form.control}
                    name={`required_fields.${index}.value`}
                    render={({ field: inputField }) => (
                      <FormItem>
                        <FormControl>
                          <div className="flex items-center gap-2">
                            <Input
                              {...inputField}
                              placeholder="เช่น rv21_date"
                              className="bg-white"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="text-red-500 hover:text-red-700 hover:bg-red-50 shrink-0"
                              onClick={() => removeRequired(index)}
                              disabled={requiredFields.length === 1}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
              {form.formState.errors.required_fields?.root && (
                <p className="text-[0.8rem] font-medium text-destructive">
                  {form.formState.errors.required_fields.root.message}
                </p>
              )}
            </div>

            {unusedColumns.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800 space-y-1">
                {unusedColumns.map((column) => (
                  <p key={column}>
                    คอลัมน์ {column} ไม่มีในเกณฑ์อื่นของกลุ่มอายุนี้ ชื่อต้องตรงกับคอลัมน์ในไฟล์นำเข้า
                    มิฉะนั้นเกณฑ์นี้จะประเมินไม่ได้กับเด็กทุกคน (บันทึกได้ถ้าเป็นวัคซีนใหม่จริง)
                  </p>
                ))}
              </div>
            )}

            {logicType === 'BRANCH' && (
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <FormLabel>ฟิลด์ทางเลือก (Branch Alt Fields)</FormLabel>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => appendBranch({ value: '' })}
                    className="h-8 text-xs bg-white"
                  >
                    <Plus className="w-3 h-3 mr-1" /> เพิ่มทางเลือก
                  </Button>
                </div>
                <FormDescription>
                  ถ้าฟิลด์บังคับไม่ผ่าน จะมาตรวจฟิลด์เหล่านี้แทน (ต้องผ่านทุกอันในนี้)
                </FormDescription>
                <div className="space-y-2">
                  {branchFields.map((field, index) => (
                    <FormField
                      key={field.id}
                      control={form.control}
                      name={`branch_alt_fields.${index}.value`}
                      render={({ field: inputField }) => (
                        <FormItem>
                          <FormControl>
                            <div className="flex items-center gap-2">
                              <Input
                                {...inputField}
                                placeholder="เช่น rv31_date"
                                className="bg-white"
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="text-red-500 hover:text-red-700 hover:bg-red-50 shrink-0"
                                onClick={() => removeBranch(index)}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  ))}
                  {branchFields.length === 0 && (
                    <p className="text-sm text-slate-500 italic text-center py-2 bg-slate-50 rounded">
                      ยังไม่มีฟิลด์ทางเลือก
                    </p>
                  )}
                </div>
                {form.formState.errors.branch_alt_fields?.root && (
                  <p className="text-[0.8rem] font-medium text-destructive">
                    {form.formState.errors.branch_alt_fields.root.message}
                  </p>
                )}
              </div>
            )}

            <section className="border rounded-lg p-4 space-y-4">
              <h3 className="font-semibold">ช่วงวันเกิดที่ใช้เกณฑ์นี้ (Birth Window)</h3>
              <p className="text-sm text-zinc-500">
                เว้นว่างได้ทั้งสองช่อง (ใช้กับเด็กทุกคนในกลุ่มอายุ) เด็กที่เกิดนอกช่วงจะไม่นับเกณฑ์นี้เลย และแสดงในประวัติว่า
                "ไม่ใช้กับเด็กรายนี้" ใช้แยกสูตรวัคซีนเมื่อกลุ่มอายุหนึ่งคร่อมวันเปลี่ยนสูตร โดยให้สองเกณฑ์ใช้วันตัดเดียวกัน
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(
                  [
                    { name: 'born_on_or_after', label: 'เกิดตั้งแต่ (รวมวันนี้)' },
                    { name: 'born_before', label: 'เกิดก่อน (ไม่รวมวันนี้)' },
                  ] as const
                ).map(({ name, label }) => (
                  <FormField
                    key={name}
                    control={form.control}
                    name={name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{label}</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="วว/ดด/ปปปป เช่น 1/5/2566"
                            inputMode="numeric"
                            className="bg-white"
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>พ.ศ. · เว้นว่าง = ไม่จำกัด</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
            </section>

            <section
              className="border rounded-lg p-4 space-y-4"
              onClickCapture={isNew ? markDateChecksEdited : undefined}
              onChangeCapture={isNew ? markDateChecksEdited : undefined}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">ตรวจสอบข้อมูลวันที่</h3>
                {isAdmin && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSuggestPairs}
                    disabled={suggesting}
                    className="h-8 text-xs bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100 hover:text-purple-800 shrink-0"
                  >
                    <Wand2 className="w-3 h-3 mr-1" />
                    {suggesting ? 'กำลังแนะนำ...' : 'แนะนำคู่เข็ม (Auto)'}
                  </Button>
                )}
              </div>
              {!rule && (
                <p className="text-sm text-zinc-500">
                  ระบบเติมค่าจากเกณฑ์อื่นในกลุ่มอายุนี้ และปรับตามคอลัมน์กับอายุเป้าหมายจนกว่าคุณจะแก้ส่วนนี้เอง
                  ค่าที่เห็นจะถูกบันทึกกับเกณฑ์
                </p>
              )}
              {rule && !rule.date_checks && (
                <p className="text-sm text-zinc-500">
                  เกณฑ์เดิมยังไม่มีการตั้งค่ารายคู่ ระบบแสดงค่าเริ่มต้นให้ตรวจทาน
                  กดบันทึกฉบับร่างและยืนยันบันทึกเพื่อใช้ค่าที่เลือก
                </p>
              )}
              <p className="text-sm text-zinc-500">
                ใช้กับเข็มในเกณฑ์นี้ แสดงรายละเอียดในประวัติการรับวัคซีน กฎวันซ้ำเป็นการตรวจข้อมูลตามที่ผู้ดูแลกำหนด
                ไม่ใช่ข้อห้ามฉีดวัคซีนร่วมกันทางการแพทย์
              </p>
              {(['before_birth', 'allow_on_birth'] as const).map((key) => (
                <FormField
                  key={key}
                  control={form.control}
                  name={`date_checks.${key}`}
                  render={({ field }) => (
                    <FormItem className="flex items-center justify-between gap-3">
                      <FormLabel>
                        {key === 'before_birth' ? 'เตือนเมื่อฉีดก่อนวันเกิด' : 'อนุญาตวันที่ฉีดตรงวันเกิด'}
                      </FormLabel>
                      <FormControl>
                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                      </FormControl>
                    </FormItem>
                  )}
                />
              ))}
              {(
                [
                  {
                    key: 'same_day_pairs',
                    array: sameDay,
                    title: 'ห้ามบันทึกวันเดียวกัน',
                    relation: 'กับ',
                  },
                  {
                    key: 'ordered_pairs',
                    array: ordered,
                    title: 'ลำดับวันที่ฉีด',
                    relation: 'ต้องไม่หลัง',
                  },
                ] as const
              ).map(({ key, array, title, relation }) => (
                <div key={key} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">{title}</h4>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => array.append({ field: '', other_field: '' })}
                    >
                      เพิ่มคู่เข็ม
                    </Button>
                  </div>
                  {array.fields.length === 0 && (
                    <p className="text-sm text-zinc-500">ไม่ได้กำหนดคู่เข็ม</p>
                  )}
                  {array.fields.map((pair, index) => (
                    <div key={pair.id} className="flex flex-wrap items-center gap-2">
                      {(['field', 'other_field'] as const).map((side, position) => (
                        <div key={side} className="flex items-center gap-2 flex-1 min-w-48">
                          {position === 1 && <span className="text-sm">{relation}</span>}
                          <FormField
                            control={form.control}
                            name={`date_checks.${key}.${index}.${side}`}
                            render={({ field }) => (
                              <FormItem className="flex-1">
                                <FormControl>
                                  <select
                                    {...field}
                                    aria-label={`${title} ${index + 1} ${position === 0 ? 'เข็มแรก' : 'เข็มที่เปรียบเทียบ'}`}
                                    className="border rounded-lg px-3 py-2 text-sm w-full bg-white"
                                  >
                                    <option value="">เลือกเข็มวัคซีน</option>
                                    {dateOptions.map((value) => (
                                      <option key={value} value={value}>
                                        {dateOptionLabel(value)}
                                      </option>
                                    ))}
                                  </select>
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => array.remove(index)}
                      >
                        ลบคู่เข็ม
                      </Button>
                    </div>
                  ))}
                </div>
              ))}
              {form.formState.errors.date_checks?.message && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.date_checks.message}
                </p>
              )}
            </section>

            <div className="flex justify-end gap-3 pt-6 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={handleClose} className="bg-white">
                ยกเลิก
              </Button>
              <Button type="submit">ตกลง (บันทึกฉบับร่าง)</Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
