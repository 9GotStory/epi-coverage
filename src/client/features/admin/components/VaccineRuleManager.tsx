import { getRuleDateChecks } from '@shared/vaccine/dateWarnings';
import { buildDoseLabeler } from '@shared/vaccine/rulePresentation';
import { describeBirthWindow, hasBirthWindow } from '@shared/vaccine/birthWindow';
import { useState, useEffect, useMemo } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '../../../shared/components/ui/card';
import { Button } from '../../../shared/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../shared/components/ui/dropdown-menu';
import { useVaccineRules } from '../../../shared/hooks/useVaccineRules';
import { useAuth } from '../../../shared/contexts/AuthContext';
import {
  LostResponseError,
  cloneVaccineRules,
  saveVaccineRules,
  seedVaccineRules,
  suggestRuleSettings,
} from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { toast } from 'sonner';
import { RuleEditModal } from './RuleEditModal';
import {
  Pencil,
  ArrowRight,
  Wand2,
  ChevronDown,
  SlidersHorizontal,
  Plus,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import type { RuleSuggestion } from '@shared/vaccineRules';
import { getCurrentFiscalYear } from '../../../shared/utils/dateUtils';
import { useAvailableYears } from '../../../shared/hooks/useAvailableYears';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker } from 'react-router';
import { AlertCircle, CheckCircle2, RotateCw, RotateCcw } from 'lucide-react'; // RotateCcw ใช้ในเมนูเครื่องมือ

interface VaccineRuleManagerProps {
  onDirtyChange?: (isDirty: boolean) => void;
}

function describeDateChecks(rule: VaccineRule, rules: VaccineRule[]) {
  const checks = getRuleDateChecks(rule, rules);
  // Issue #130: ป้ายชื่อเข็มเดียวกับข้อสังเกตวันที่และตัวเลือกคู่เข็ม
  const name = buildDoseLabeler(rules);
  return [
    `ตรวจฉีดก่อนวันเกิด: ${checks.before_birth ? 'เปิด' : 'ปิด'}`,
    `ฉีดตรงวันเกิด: ${checks.allow_on_birth ? 'อนุญาต' : 'ไม่อนุญาต'}`,
    `ห้ามวันซ้ำ: ${checks.same_day_pairs.map((p) => `${name(p.field)} กับ ${name(p.other_field)}`).join(', ') || 'ไม่มี'}`,
    `ลำดับวันที่: ${checks.ordered_pairs.map((p) => `${name(p.field)} ต้องไม่หลัง ${name(p.other_field)}`).join(', ') || 'ไม่มี'}`,
  ].join('; ');
}

/** What the server or the page adds to a rule; staff change everything else. */
const NOT_SETTINGS = new Set(['rule_id', 'fiscal_year', 'age_group', 'metric_key', 'source_aware']);

/** The settings of a rule as one comparable text. An empty setting equals one that is absent. */
const settingsOf = (rule: VaccineRule) =>
  JSON.stringify(
    Object.entries(rule)
      .filter(([key, value]) => !NOT_SETTINGS.has(key) && value !== undefined && value !== '')
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/** What saving the draft would change of the stored rules. */
function changesOf(stored: VaccineRule[], draft: VaccineRule[], deletedRuleIds: string[]) {
  const storedById = new Map(stored.map((r) => [r.rule_id, r]));
  const remaining = draft.filter((r) => !deletedRuleIds.includes(r.rule_id));
  const modified = remaining.filter((r) => {
    const original = storedById.get(r.rule_id);
    return original && settingsOf(original) !== settingsOf(r);
  });
  // Issue #148: a draft rule with no stored original is an addition (unless it is marked for deletion)
  const added = remaining.filter((r) => !storedById.has(r.rule_id));
  const deleted = stored.filter((r) => deletedRuleIds.includes(r.rule_id));
  return { modified, added, deleted, any: modified.length + added.length + deleted.length > 0 };
}

export const VaccineRuleManager = ({ onDirtyChange }: VaccineRuleManagerProps) => {
  const currentYear = getCurrentFiscalYear();
  // เครื่องมือจัดการเกณฑ์ (Auto/Restore) แสดงเฉพาะ admin และ superadmin
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const [fiscalYear, setFiscalYear] = useState<number>(currentYear);
  const { years: availableYears } = useAvailableYears();
  const [ageGroup, setAgeGroup] = useState<string>('1yr');
  const [isProcessing, setIsProcessing] = useState(false);
  const [editingRule, setEditingRule] = useState<VaccineRule | null>(null);
  const [isAddingRule, setIsAddingRule] = useState(false);
  // Issue #148: rules marked "จะถูกลบ" in the draft, sent as deleted_rule_ids on Batch Save
  const [deletedRuleIds, setDeletedRuleIds] = useState<string[]>([]);
  const [hasUnsavedChangesState, setHasUnsavedChangesState] = useState(false);
  const [draftRules, setDraftRules] = useState<VaccineRule[] | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  /** The Fiscal Year of the last save, which may no longer be the one on the screen. */
  const [savedYear, setSavedYear] = useState<number | null>(null);

  const setHasUnsavedChanges = (val: boolean) => {
    setHasUnsavedChangesState(val);
    onDirtyChange?.(val);
  };

  const hasUnsavedChanges = hasUnsavedChangesState;

  const queryClient = useQueryClient();
  const { rules, isLoading, error } = useVaccineRules(fiscalYear, ageGroup);

  const displayRules = draftRules || rules;

  const isStored = (ruleId: string) => rules.some((r) => r.rule_id === ruleId);
  const {
    modified: modifiedRuleDiffs,
    added: addedRules,
    deleted: deletedRules,
    any: hasReviewChanges,
  } = changesOf(rules, displayRules, deletedRuleIds);
  // The rule set as it will be saved; memoized so the open rule form is not reset on every render
  const remainingRules = useMemo(
    () => displayRules.filter((r) => !deletedRuleIds.includes(r.rule_id)),
    [displayRules, deletedRuleIds],
  );
  const remainingRuleCount = remainingRules.length;

  const modifiedRuleNames = modifiedRuleDiffs.map((r) => r.display_name);

  // Prevent closing tab/window if there are unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = ''; // Standard way to show browser prompt
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Prevent in-app navigation if there are unsaved changes
  const blocker = useBlocker(hasUnsavedChanges);

  const discardDraft = () => {
    setDraftRules(null);
    setDeletedRuleIds([]);
    setHasUnsavedChanges(false);
  };

  const handleYearChange = (v: string) => {
    if (hasUnsavedChanges) {
      if (
        !window.confirm(
          'คุณมีการเปลี่ยนแปลงที่ยังไม่ได้กด Batch Save หากเปลี่ยนปีงบประมาณตอนนี้ข้อมูลที่แก้ไว้จะหายไป ต้องการเปลี่ยนปีงบประมาณหรือไม่?',
        )
      )
        return;
    }
    discardDraft();
    setFiscalYear(Number(v));
  };

  const handleAgeGroupChange = (v: string) => {
    if (hasUnsavedChanges) {
      if (
        !window.confirm(
          'คุณมีการเปลี่ยนแปลงที่ยังไม่ได้กด Batch Save หากเปลี่ยนกลุ่มอายุตอนนี้ข้อมูลที่แก้ไว้จะหายไป ต้องการเปลี่ยนกลุ่มอายุหรือไม่?',
        )
      )
        return;
    }
    discardDraft();
    setAgeGroup(v);
  };

  /** Issue #291: the Worker computes the summaries of an earlier Fiscal Year only when asked to. */
  const keepsSummaries = (year: number) => year < currentYear;

  const refreshSummaries = () => {
    for (const key of [
      'dashboardSummaries',
      'dashboardSummariesMultiYear',
      'dashboardSummaryYears',
    ]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  /** Seeds, restores or clones the Fiscal Year on screen, then shows the rules the server has. */
  const changeYearRules = async (
    change: () => Promise<void>,
    messages: { done: string; failed: string },
  ) => {
    setIsProcessing(true);
    try {
      await change();
      toast.success(messages.done);
      discardDraft();
    } catch (err) {
      toast.error(errorMessage(err, messages.failed));
      // The rules may have been replaced, and then the draft is of rules that no longer exist
      if (err instanceof LostResponseError) discardDraft();
    } finally {
      // After a failure too: only the server knows what a Lost Response did
      await queryClient.invalidateQueries({ queryKey: ['vaccineRules'] });
      refreshSummaries();
      setIsProcessing(false);
    }
  };

  const handleSeedRules = () =>
    changeYearRules(() => seedVaccineRules(fiscalYear, false), {
      done: `สร้างกฎเริ่มต้นสำหรับปี ${fiscalYear} สำเร็จ`,
      failed: 'เกิดข้อผิดพลาดในการสร้างกฎ',
    });

  const handleRestoreDefaults = async () => {
    if (
      !window.confirm(
        `คุณแน่ใจหรือไม่ที่จะลบเกณฑ์วัคซีนทั้งหมดของปี ${fiscalYear} และคืนค่าเริ่มต้น? การกระทำนี้ไม่สามารถยกเลิกได้`,
      )
    )
      return;
    await changeYearRules(() => seedVaccineRules(fiscalYear, true), {
      done: `คืนค่าเริ่มต้นสำหรับปี ${fiscalYear} สำเร็จ`,
      failed: 'เกิดข้อผิดพลาดในการคืนค่าเริ่มต้น',
    });
  };

  const handleCloneRules = (fromYear: number) =>
    changeYearRules(() => cloneVaccineRules(fromYear, fiscalYear), {
      done: `คัดลอกกฎจากปี ${fromYear} สำเร็จ`,
      failed: 'เกิดข้อผิดพลาดในการคัดลอกกฎ',
    });

  const handleSaveModal = (updatedRule: VaccineRule) => {
    const currentRules = draftRules || rules;
    const newRules = currentRules.some((r) => r.rule_id === updatedRule.rule_id)
      ? currentRules.map((r) => (r.rule_id === updatedRule.rule_id ? updatedRule : r))
      : [...currentRules, updatedRule];
    setDraftRules(newRules);
    setHasUnsavedChanges(true);
    setEditingRule(null);
    setIsAddingRule(false);
  };

  // Issue #148: deleting only marks the rule, undoable until Batch Save. A marked unsaved addition is
  // simply not sent; only stored rules go to the server as deleted_rule_ids.
  const handleToggleDelete = (rule: VaccineRule) => {
    setDeletedRuleIds((ids) =>
      ids.includes(rule.rule_id) ? ids.filter((id) => id !== rule.rule_id) : [...ids, rule.rule_id],
    );
    setHasUnsavedChanges(true);
  };

  /** Puts one suggested setting of every rule into the draft. `changeOf` is `null` where a rule keeps its own. */
  const applySuggestions = async (
    changeOf: (rule: VaccineRule, suggestion: RuleSuggestion) => Partial<VaccineRule> | null,
    messages: { applied: string; unchanged: string; failed: string },
  ) => {
    const currentRules = draftRules || rules;
    if (!currentRules || currentRules.length === 0) return;

    try {
      setIsProcessing(true);
      const suggestions = await suggestRuleSettings(currentRules);
      const byId = new Map(suggestions.map((s) => [s.rule_id, s]));
      let hasChanges = false;
      const newRules = currentRules.map((rule) => {
        const suggestion = byId.get(rule.rule_id);
        const change = suggestion && changeOf(rule, suggestion);
        if (!change) return rule;
        hasChanges = true;
        return { ...rule, ...change };
      });

      if (hasChanges) {
        setDraftRules(newRules);
        setHasUnsavedChanges(true);
        toast.success(messages.applied);
      } else {
        toast.info(messages.unchanged);
      }
    } catch (err) {
      toast.error(`${messages.failed}: ` + errorMessage(err, 'Unknown error'));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAutoSetTargetAge = () =>
    applySuggestions(
      // ไม่มีค่าเริ่มต้น (null) → ไม่แตะ ให้ Admin ตั้งค่าเองผ่านหน้าแก้ไข
      (rule, { target_age_months }) =>
        target_age_months === null || rule.target_age_months === target_age_months
          ? null
          : { target_age_months },
      {
        applied: 'อัปเดตอายุเป้าหมายจากค่าเริ่มต้นสำเร็จ! โปรดกดยืนยันบันทึกเพื่อบันทึกลงฐานข้อมูล',
        unchanged: 'อายุเป้าหมายทุกเกณฑ์ถูกตั้งค่าไว้ตรงกับค่าเริ่มต้นอยู่แล้ว',
        failed: 'ดึงค่าเริ่มต้นอายุเป้าหมายไม่สำเร็จ',
      },
    );

  const handleAutoSetDateChecks = () =>
    applySuggestions(
      (rule, { date_checks }) =>
        JSON.stringify(rule.date_checks) === JSON.stringify(date_checks) ? null : { date_checks },
      {
        applied: 'อัปเดตคู่เข็มตรวจวันที่จากค่าเริ่มต้นสำเร็จ! โปรดตรวจทาน diff และกดยืนยันบันทึก',
        unchanged: 'คู่เข็มตรวจวันที่ทุกเกณฑ์ตรงกับค่าเริ่มต้นอยู่แล้ว',
        failed: 'แนะนำคู่เข็มไม่สำเร็จ',
      },
    );

  const handleBatchSaveClick = () => {
    setShowConfirmModal(true);
  };

  const executeBatchSave = async () => {
    setIsProcessing(true);
    let failure: unknown;
    try {
      await saveVaccineRules(
        fiscalYear,
        ageGroup,
        remainingRules,
        deletedRules.map((r) => r.rule_id),
      );
    } catch (err) {
      failure = err;
    }
    // After a failure too: only the server knows what a Lost Response did
    await queryClient.invalidateQueries({ queryKey: ['vaccineRules'] });
    if (failure instanceof LostResponseError) {
      const stored = queryClient.getQueryData<VaccineRule[]>([
        'vaccineRules',
        fiscalYear,
        ageGroup,
      ]);
      // Nothing left to change: the save ran and only its answer was lost
      if (stored && !changesOf(stored, displayRules, deletedRuleIds).any) failure = undefined;
    }
    if (failure) {
      toast.error(errorMessage(failure, 'เกิดข้อผิดพลาดในการบันทึก'));
    } else {
      toast.success('บันทึกเกณฑ์วัคซีนทั้งหมดลงฐานข้อมูลสำเร็จ!');
      discardDraft();
      setShowConfirmModal(false);
      setSavedYear(fiscalYear);
      refreshSummaries();
    }
    setIsProcessing(false);
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>จัดการเกณฑ์การประเมินวัคซีน (Vaccine Rules Engine)</CardTitle>
          <CardDescription>
            ตั้งค่าเงื่อนไขการประเมินวัคซีนแยกตามปีงบประมาณ สามารถปรับเปลี่ยนได้โดยไม่ต้องแก้โค้ด
          </CardDescription>
        </div>
        {displayRules.length > 0 && (
          <Button
            onClick={handleBatchSaveClick}
            disabled={isProcessing || !hasUnsavedChanges}
            className={`transition-all ${hasUnsavedChanges ? 'bg-blue-600 hover:bg-blue-700 text-white ring-2 ring-blue-300 ring-offset-2 animate-pulse' : 'bg-slate-200 text-slate-500 hover:bg-slate-300'}`}
          >
            บันทึกการแก้ไขทั้งหมด (Batch Save)
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {hasUnsavedChanges && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="w-full">
              <h4 className="font-semibold text-amber-800">มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก (Draft)</h4>
              <p className="text-sm text-amber-700 mt-1">
                ตารางด้านล่างแสดงผลฉบับร่าง กรุณากดปุ่ม <strong>"บันทึกการแก้ไขทั้งหมด"</strong> ด้านบนขวา
                เพื่อบันทึกลงฐานข้อมูลจริง
              </p>

              {[
                { title: 'รายการเกณฑ์วัคซีนที่ถูกแก้ไข:', names: modifiedRuleNames },
                { title: 'เกณฑ์ที่เพิ่มใหม่:', names: addedRules.map((r) => r.display_name) },
                { title: 'เกณฑ์ที่จะถูกลบ:', names: deletedRules.map((r) => r.display_name) },
              ]
                .filter((group) => group.names.length > 0)
                .map((group) => (
                  <div
                    key={group.title}
                    className="mt-3 p-3 bg-white/60 rounded border border-amber-100"
                  >
                    <span className="text-xs font-semibold text-amber-800 mb-1 block">
                      {group.title}
                    </span>
                    <ul className="list-disc list-inside text-sm text-amber-700 space-y-0.5">
                      {group.names.map((name, i) => (
                        <li key={i}>{name}</li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          </div>
        )}

        {savedYear !== null && !hasUnsavedChanges && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="font-semibold text-emerald-800">บันทึกข้อมูลกฎสำเร็จแล้ว!</h4>
                <p className="text-sm text-emerald-700 mt-1">
                  {keepsSummaries(savedYear)
                    ? `สรุป Dashboard ของปีงบประมาณ ${savedYear} ยังเป็นตัวเลขเดิม เพราะระบบไม่คำนวณปีที่ผ่านมาแล้วใหม่เอง หากต้องการตัวเลขตามเกณฑ์ที่เพิ่งแก้ ให้สั่งประมวลผลใหม่`
                    : `สรุป Dashboard ของปีงบประมาณ ${savedYear} คำนวณใหม่ตามเกณฑ์ที่บันทึกแล้ว`}
                </p>
              </div>
            </div>
            {keepsSummaries(savedYear) && (
              <Link to="/upload">
                <Button className="bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shadow-sm">
                  <RotateCw className="w-4 h-4 mr-2" />
                  ไปหน้าอัปโหลดเพื่อ Re-sync
                </Button>
              </Link>
            )}
          </div>
        )}

        <div className="flex flex-col md:flex-row gap-4 mb-6">
          <div className="w-[200px]">
            <label className="text-sm font-medium mb-1 block">ปีงบประมาณ</label>
            <Select value={String(fiscalYear)} onValueChange={handleYearChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableYears.map((year) => (
                  <SelectItem key={year} value={String(year)}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-[200px]">
            <label className="text-sm font-medium mb-1 block">กลุ่มอายุ</label>
            <Select value={ageGroup} onValueChange={handleAgeGroupChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1yr">เด็กอายุ 1 ปี</SelectItem>
                <SelectItem value="2yr">เด็กอายุ 2 ปี</SelectItem>
                <SelectItem value="3yr">เด็กอายุ 3 ปี</SelectItem>
                <SelectItem value="5yr">เด็กอายุ 5 ปี</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isAdmin && displayRules.length > 0 && (
            <div className="flex flex-wrap items-end gap-2 mb-1">
              {/* Issue #148: only beside existing rules — an empty fiscal year starts from seed or clone */}
              <Button
                variant="outline"
                className="bg-white"
                onClick={() => setIsAddingRule(true)}
                disabled={isProcessing}
              >
                <Plus className="w-4 h-4 mr-2" />
                เพิ่มเกณฑ์
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="bg-white" disabled={isProcessing}>
                    <SlidersHorizontal className="w-4 h-4 mr-2" />
                    เครื่องมือจัดการเกณฑ์
                    <ChevronDown className="w-4 h-4 ml-1 text-slate-400" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel>ตั้งค่าจากค่าเริ่มต้นของระบบ (Auto)</DropdownMenuLabel>
                  <DropdownMenuItem onClick={handleAutoSetTargetAge} disabled={isProcessing}>
                    <Wand2 className="w-4 h-4 mr-2 text-purple-600 shrink-0" />
                    <div className="flex flex-col">
                      <span>อัปเดตอายุเป้าหมาย (Auto)</span>
                      <span className="text-xs text-slate-500">
                        ดึงอายุเป้าหมายทุกเกณฑ์จากตารางมาตรฐาน
                      </span>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleAutoSetDateChecks} disabled={isProcessing}>
                    <Wand2 className="w-4 h-4 mr-2 text-purple-600 shrink-0" />
                    <div className="flex flex-col">
                      <span>อัปเดตคู่เข็มตรวจวันที่ (Auto)</span>
                      <span className="text-xs text-slate-500">เติมคู่ห้ามวันซ้ำ / ลำดับวันที่ให้ทุกเกณฑ์</span>
                    </div>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={handleRestoreDefaults}
                    disabled={isProcessing}
                    className="text-red-600 focus:text-red-700 focus:bg-red-50"
                  >
                    <RotateCcw className="w-4 h-4 mr-2 shrink-0" />
                    <div className="flex flex-col">
                      <span>คืนค่าเริ่มต้น (Restore)</span>
                      <span className="text-xs text-red-400">
                        ล้างกฎของปีนี้ทั้งหมดแล้ว seed ใหม่ — การแก้ไขทั้งหมดจะหาย
                      </span>
                    </div>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-slate-500">กำลังโหลด...</div>
        ) : error ? (
          <div className="py-8 text-center text-red-500">{error}</div>
        ) : displayRules.length === 0 ? (
          <div className="py-12 text-center bg-slate-50 rounded-lg border border-dashed border-slate-200">
            <h3 className="text-lg font-medium text-slate-700 mb-2">
              ยังไม่มีเกณฑ์วัคซีนสำหรับปี {fiscalYear}
            </h3>
            {isAdmin ? (
              <>
                <p className="text-slate-500 mb-6">
                  คุณสามารถสร้างเกณฑ์เริ่มต้น (Default) หรือคัดลอกเกณฑ์จากปีที่ผ่านมา
                </p>
                <div className="flex flex-col justify-center gap-4 sm:flex-row">
                  <Button onClick={handleSeedRules} disabled={isProcessing}>
                    สร้างเกณฑ์เริ่มต้น (Default Rules)
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleCloneRules(fiscalYear - 1)}
                    disabled={isProcessing}
                  >
                    คัดลอกเกณฑ์จากปี {fiscalYear - 1}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-slate-500 mb-6">กรุณาติดต่อผู้ดูแลระบบเพื่อสร้างเกณฑ์วัคซีนสำหรับปีนี้</p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-600 font-medium border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">ชื่อเกณฑ์</th>
                  <th className="py-3 px-4">มุมมอง (View)</th>
                  <th className="py-3 px-4">เงื่อนไข (Logic)</th>
                  <th className="py-3 px-4">ฟิลด์ที่ต้องการ</th>
                  <th className="py-3 px-4">สถานะ</th>
                  <th className="py-3 px-4 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayRules.map((rule) => {
                  const isDeleted = deletedRuleIds.includes(rule.rule_id);
                  const isLastRemaining = !isDeleted && remainingRuleCount <= 1;
                  return (
                    <tr
                      key={rule.rule_id}
                      className={isDeleted ? 'bg-rose-50/60' : 'hover:bg-slate-50/50'}
                    >
                      <td className="py-3 px-4">
                        <div
                          className={`font-medium flex items-center gap-2 ${isDeleted ? 'text-slate-400 line-through' : 'text-slate-800'}`}
                        >
                          {rule.display_name}
                          {isDeleted && (
                            <span className="no-underline px-2 py-0.5 bg-rose-100 text-rose-700 text-[10px] font-bold rounded-full">
                              จะถูกลบ
                            </span>
                          )}
                          {addedRules.includes(rule) && (
                            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded-full">
                              เพิ่มใหม่
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {rule.vaccine_group} • HDC: {rule.hdc_code || '-'}
                        </div>
                        {hasBirthWindow(rule) && (
                          <div className="text-xs text-slate-600">{describeBirthWindow(rule)}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-1 rounded text-xs ${rule.view_type === 1 ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}
                        >
                          View {rule.view_type}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-mono text-xs bg-slate-100 px-2 py-1 rounded">
                          {rule.logic_type}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div
                          className="text-xs max-w-[200px] truncate"
                          title={rule.required_fields.join(', ')}
                        >
                          {rule.required_fields.join(', ')}
                        </div>
                        {rule.logic_type === 'BRANCH' &&
                          rule.branch_alt_fields &&
                          rule.branch_alt_fields.length > 0 && (
                            <div
                              className="text-xs text-slate-500 truncate"
                              title={rule.branch_alt_fields.join(', ')}
                            >
                              OR: {rule.branch_alt_fields.join(', ')}
                            </div>
                          )}
                      </td>
                      <td className="py-3 px-4">
                        {rule.is_active ? (
                          <span className="text-green-600 font-medium">Active</span>
                        ) : (
                          <span className="text-slate-400">Inactive</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isDeleted ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`ยกเลิกการลบ ${rule.display_name}`}
                            onClick={() => handleToggleDelete(rule)}
                          >
                            <Undo2 className="w-4 h-4 mr-1 text-slate-500" />
                            ยกเลิกการลบ
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`แก้ไขเกณฑ์ ${rule.display_name}`}
                              onClick={() => setEditingRule(rule)}
                            >
                              <Pencil className="w-4 h-4 text-slate-500" />
                            </Button>
                            {isAdmin && (
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`ลบเกณฑ์ ${rule.display_name}`}
                                title={
                                  isLastRemaining
                                    ? 'ลบไม่ได้: กลุ่มอายุต้องเหลือเกณฑ์อย่างน้อย 1 รายการ — ใช้ปิดใช้งานแทน'
                                    : 'ลบเกณฑ์ (ยกเลิกได้ก่อน Batch Save)'
                                }
                                disabled={isLastRemaining}
                                onClick={() => handleToggleDelete(rule)}
                              >
                                <Trash2 className="w-4 h-4 text-rose-500" />
                              </Button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {(editingRule || isAddingRule) && (
        <RuleEditModal
          allRules={remainingRules}
          rule={editingRule}
          isNewRule={!editingRule || !isStored(editingRule.rule_id)}
          isOpen={!!editingRule || isAddingRule}
          onClose={() => {
            setEditingRule(null);
            setIsAddingRule(false);
          }}
          onSave={handleSaveModal}
          fiscalYear={fiscalYear}
          ageGroup={ageGroup}
        />
      )}

      {/* Unsaved Changes Navigation Blocker Modal */}
      {blocker.state === 'blocked' && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-2xl border border-red-100 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-4 text-red-600">
              <AlertCircle className="w-7 h-7" />
              <h3 className="text-xl font-bold">ยังไม่ได้บันทึกข้อมูล!</h3>
            </div>
            <p className="text-slate-600 mb-6 text-base">
              คุณมีการเปลี่ยนแปลงฉบับร่างที่ยังไม่ได้กด <strong>"Batch Save"</strong>
              <br />
              หากเปลี่ยนหน้าตอนนี้ข้อมูลที่แก้ไว้จะหายไปทั้งหมด ต้องการดำเนินการต่อหรือไม่?
            </p>
            <div className="flex justify-end gap-3 mt-2">
              <Button
                variant="outline"
                size="lg"
                onClick={() => blocker.reset?.()}
                className="font-medium"
              >
                ยกเลิก (อยู่หน้านี้ต่อ)
              </Button>
              <Button
                size="lg"
                className="bg-red-600 hover:bg-red-700 text-white font-medium"
                onClick={() => {
                  queryClient.resetQueries({ queryKey: ['vaccineRules'] }); // Clear optimistic cache
                  blocker.proceed?.();
                }}
              >
                ยืนยันที่จะทิ้งการเปลี่ยนแปลง
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Save Confirmation Diff Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-xl p-6 max-w-2xl w-full shadow-2xl border border-blue-100 max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 mb-2 text-blue-600 shrink-0">
              <CheckCircle2 className="w-7 h-7" />
              <h3 className="text-xl font-bold">ยืนยันการบันทึกการเปลี่ยนแปลง</h3>
            </div>
            <p className="text-slate-600 mb-4 text-sm shrink-0">
              กรุณาตรวจสอบการเปลี่ยนแปลงด้านล่างนี้ก่อนทำการบันทึกลงฐานข้อมูล
            </p>

            <div className="overflow-y-auto pr-2 flex-1 min-h-[100px]">
              {!hasReviewChanges ? (
                <div className="text-center py-12 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                  <p className="text-slate-500 font-medium">ไม่มีการเปลี่ยนแปลงข้อมูล</p>
                </div>
              ) : (
                <div className="space-y-6">
                  {modifiedRuleDiffs.length > 0 && (
                    <section className="space-y-4">
                      <h4 className="font-semibold text-slate-700">
                        แก้ไข{' '}
                        <span className="text-slate-400 font-normal">
                          ({modifiedRuleDiffs.length})
                        </span>
                      </h4>
                      {modifiedRuleDiffs.map((draft) => {
                        const original = rules.find((r) => r.rule_id === draft.rule_id)!;
                        const hasNameChange = original.display_name !== draft.display_name;

                        const renderStringDiff = (
                          label: string,
                          oldVal: string,
                          newVal: string,
                        ) => (
                          <div className="grid grid-cols-[120px_1fr] gap-4 items-center p-3 rounded-lg hover:bg-slate-50 transition-colors border border-transparent hover:border-slate-100">
                            <span className="text-slate-500 font-medium text-sm">{label}:</span>
                            <div className="flex items-center gap-3">
                              <div
                                className="flex-1 px-3 py-2 bg-rose-50/50 border border-rose-100 rounded-md text-rose-700 line-through decoration-rose-300 opacity-75 text-sm truncate"
                                title={oldVal}
                              >
                                {oldVal}
                              </div>
                              <div className="shrink-0 flex items-center justify-center w-7 h-7 rounded-full bg-slate-100 shadow-sm border border-slate-200">
                                <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                              </div>
                              <div
                                className="flex-1 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-800 font-medium text-sm shadow-sm truncate"
                                title={newVal}
                              >
                                {newVal}
                              </div>
                            </div>
                          </div>
                        );

                        const renderArrayDiff = (
                          label: string,
                          oldArr: string[],
                          newArr: string[],
                        ) => (
                          <div className="grid grid-cols-[120px_1fr] gap-4 items-start p-3 rounded-lg hover:bg-slate-50 transition-colors border border-transparent hover:border-slate-100">
                            <span className="text-slate-500 font-medium text-sm pt-2">
                              {label}:
                            </span>
                            <div className="flex items-start gap-3">
                              <div className="flex-1 flex flex-wrap gap-1.5 p-2 bg-rose-50/50 border border-rose-100 rounded-md min-h-[40px] items-center">
                                {oldArr.length === 0 ? (
                                  <span className="text-rose-400 text-xs italic px-1">ไม่มีข้อมูล</span>
                                ) : (
                                  oldArr.map((val, i) => (
                                    <span
                                      key={i}
                                      className="px-2 py-0.5 bg-rose-100/80 text-rose-700 text-xs rounded-full line-through decoration-rose-400 opacity-80"
                                    >
                                      {val}
                                    </span>
                                  ))
                                )}
                              </div>
                              <div className="shrink-0 flex items-center justify-center w-7 h-7 rounded-full bg-slate-100 shadow-sm border border-slate-200 mt-1.5">
                                <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                              </div>
                              <div className="flex-1 flex flex-wrap gap-1.5 p-2 bg-emerald-50 border border-emerald-200 rounded-md min-h-[40px] items-center shadow-sm">
                                {newArr.length === 0 ? (
                                  <span className="text-emerald-500 text-xs italic px-1">
                                    ไม่มีข้อมูล
                                  </span>
                                ) : (
                                  newArr.map((val, i) => (
                                    <span
                                      key={i}
                                      className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-xs rounded-full font-medium shadow-sm border border-emerald-200"
                                    >
                                      {val}
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        );

                        return (
                          <div
                            key={draft.rule_id}
                            className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden transition-all hover:shadow-md"
                          >
                            <div className="bg-slate-50 px-4 py-3 border-b border-slate-100 flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center shrink-0">
                                <Pencil className="w-4 h-4 text-blue-600" />
                              </div>
                              <div>
                                <h4 className="font-bold text-slate-800 flex items-center gap-2">
                                  {original.display_name}
                                  {hasNameChange && (
                                    <span className="px-2 py-0.5 bg-amber-100 text-amber-700 text-[10px] uppercase font-bold rounded-full tracking-wider">
                                      Renamed
                                    </span>
                                  )}
                                </h4>
                                <div className="text-xs text-slate-500 mt-0.5">
                                  รหัส:{' '}
                                  <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-700 font-mono">
                                    {draft.rule_id}
                                  </code>
                                </div>
                              </div>
                            </div>

                            <div className="p-2 space-y-1 divide-y divide-slate-50">
                              {hasNameChange &&
                                renderStringDiff(
                                  'ชื่อเกณฑ์',
                                  original.display_name,
                                  draft.display_name,
                                )}
                              {original.vaccine_group !== draft.vaccine_group &&
                                renderStringDiff(
                                  'กลุ่มวัคซีน',
                                  original.vaccine_group || '-',
                                  draft.vaccine_group || '-',
                                )}
                              {original.hdc_code !== draft.hdc_code &&
                                renderStringDiff(
                                  'รหัส HDC',
                                  original.hdc_code || '-',
                                  draft.hdc_code || '-',
                                )}
                              {original.target_age_months !== draft.target_age_months &&
                                renderStringDiff(
                                  'อายุเป้าหมาย (เดือน)',
                                  original.target_age_months?.toString() || 'ค่าตั้งต้น',
                                  draft.target_age_months?.toString() || 'ค่าตั้งต้น',
                                )}
                              {original.logic_type !== draft.logic_type &&
                                renderStringDiff(
                                  'เงื่อนไข (Logic)',
                                  original.logic_type,
                                  draft.logic_type,
                                )}
                              {original.view_type !== draft.view_type &&
                                renderStringDiff(
                                  'มุมมอง (View)',
                                  `View ${original.view_type}`,
                                  `View ${draft.view_type}`,
                                )}
                              {original.is_active !== draft.is_active &&
                                renderStringDiff(
                                  'สถานะ',
                                  original.is_active ? 'Active' : 'Inactive',
                                  draft.is_active ? 'Active' : 'Inactive',
                                )}
                              {original.is_required_for_v2 !== draft.is_required_for_v2 &&
                                renderStringDiff(
                                  'บังคับใช้ View 2',
                                  original.is_required_for_v2 ? 'ใช่' : 'ไม่ใช่',
                                  draft.is_required_for_v2 ? 'ใช่' : 'ไม่ใช่',
                                )}
                              {JSON.stringify(original.required_fields) !==
                                JSON.stringify(draft.required_fields) &&
                                renderArrayDiff(
                                  'ฟิลด์ที่ต้องการ',
                                  original.required_fields,
                                  draft.required_fields,
                                )}
                              {JSON.stringify(original.branch_alt_fields || []) !==
                                JSON.stringify(draft.branch_alt_fields || []) &&
                                renderArrayDiff(
                                  'ฟิลด์ทางเลือก',
                                  original.branch_alt_fields || [],
                                  draft.branch_alt_fields || [],
                                )}
                              {JSON.stringify(original.date_checks) !==
                                JSON.stringify(draft.date_checks) &&
                                renderStringDiff(
                                  'ตรวจสอบข้อมูลวันที่',
                                  describeDateChecks(original, rules),
                                  describeDateChecks(draft, displayRules),
                                )}
                              {original.note !== draft.note &&
                                renderStringDiff(
                                  'หมายเหตุ',
                                  original.note || '-',
                                  draft.note || '-',
                                )}
                              {describeBirthWindow(original) !== describeBirthWindow(draft) &&
                                renderStringDiff(
                                  'ช่วงวันเกิด (Birth Window)',
                                  describeBirthWindow(original) || 'ไม่จำกัด',
                                  describeBirthWindow(draft) || 'ไม่จำกัด',
                                )}
                            </div>
                          </div>
                        );
                      })}
                    </section>
                  )}

                  {/* Issue #148: a new rule is shown with every field, since it has no original to diff */}
                  {addedRules.length > 0 && (
                    <section className="space-y-4">
                      <h4 className="font-semibold text-emerald-700">
                        เพิ่มใหม่{' '}
                        <span className="text-emerald-500 font-normal">({addedRules.length})</span>
                      </h4>
                      {addedRules.map((added) => {
                        const fields: [string, string | string[]][] = [
                          ['ชื่อเกณฑ์', added.display_name],
                          ['กลุ่มวัคซีน', added.vaccine_group],
                          ['รหัส HDC', added.hdc_code || '-'],
                          ['มุมมอง (View)', `View ${added.view_type}`],
                          ['เงื่อนไข (Logic)', added.logic_type],
                          ['ฟิลด์ที่ต้องการ', added.required_fields],
                          ...(added.logic_type === 'BRANCH'
                            ? [['ฟิลด์ทางเลือก', added.branch_alt_fields || []] as [string, string[]]]
                            : []),
                          ['อายุเป้าหมาย (เดือน)', String(added.target_age_months ?? '-')],
                          ['สถานะ', added.is_active ? 'Active' : 'Inactive'],
                          ['บังคับใช้ View 2', added.is_required_for_v2 ? 'ใช่' : 'ไม่ใช่'],
                          ['ตรวจสอบข้อมูลวันที่', describeDateChecks(added, remainingRules)],
                          ['หมายเหตุ', added.note || '-'],
                          ['ช่วงวันเกิด (Birth Window)', describeBirthWindow(added) || 'ไม่จำกัด'],
                        ];
                        return (
                          <div
                            key={added.rule_id}
                            className="bg-white border border-emerald-200 rounded-xl shadow-sm overflow-hidden"
                          >
                            <div className="bg-emerald-50 px-4 py-3 border-b border-emerald-100 flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center shrink-0">
                                <Plus className="w-4 h-4 text-emerald-600" />
                              </div>
                              <div className="text-xs text-slate-500">
                                รหัส:{' '}
                                <code className="bg-white px-1 py-0.5 rounded text-slate-700 font-mono">
                                  {added.rule_id}
                                </code>
                              </div>
                            </div>
                            <dl className="p-3 divide-y divide-slate-50">
                              {fields.map(([label, value]) => (
                                <div
                                  key={label}
                                  className="grid grid-cols-[160px_1fr] gap-4 py-2 text-sm"
                                >
                                  <dt className="text-slate-500 font-medium">{label}:</dt>
                                  <dd className="text-slate-800 flex flex-wrap gap-1.5">
                                    {Array.isArray(value) ? (
                                      value.map((field) => (
                                        <span
                                          key={field}
                                          className="px-2 py-0.5 bg-emerald-50 text-emerald-800 text-xs rounded-full border border-emerald-200"
                                        >
                                          {field}
                                        </span>
                                      ))
                                    ) : (
                                      <span>{value}</span>
                                    )}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        );
                      })}
                    </section>
                  )}

                  {deletedRules.length > 0 && (
                    <section className="space-y-3">
                      <h4 className="font-semibold text-rose-700">
                        ลบ{' '}
                        <span className="text-rose-400 font-normal">({deletedRules.length})</span>
                      </h4>
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800 space-y-1">
                        <p>
                          การลบทำให้ความต่อเนื่องข้ามปีของตัวชี้วัดนี้สิ้นสุดที่ปีงบประมาณนี้ในหน้าเปรียบเทียบ
                          เกณฑ์ชื่อเดียวกันที่เพิ่มภายหลังจะเป็นตัวชี้วัดใหม่{' '}
                          {keepsSummaries(fiscalYear)
                            ? 'ส่วนผลสรุป Dashboard ที่บันทึกไว้แล้วไม่เปลี่ยน'
                            : 'ส่วนผลสรุป Dashboard ของปีนี้จะคำนวณใหม่ตามเกณฑ์ที่เหลือ'}
                        </p>
                        <p>
                          ถ้าต้องการหยุดใช้เกณฑ์ชั่วคราว ให้ปิดใช้งาน (Inactive) แทนการลบ
                          เกณฑ์ที่ปิดใช้งานยังอยู่ในการตั้งค่าและถูกคัดลอกไปปีถัดไป
                        </p>
                      </div>
                      <ul className="space-y-2">
                        {deletedRules.map((deleted) => (
                          <li
                            key={deleted.rule_id}
                            className="flex items-center gap-3 px-4 py-3 bg-white border border-rose-200 rounded-xl"
                          >
                            <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                            <div>
                              <div className="font-medium text-slate-800">
                                {deleted.display_name}
                              </div>
                              <div className="text-xs text-slate-500">
                                รหัส:{' '}
                                <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-700 font-mono">
                                  {deleted.rule_id}
                                </code>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-100 shrink-0">
              <Button
                variant="outline"
                size="lg"
                onClick={() => setShowConfirmModal(false)}
                className="font-medium"
                disabled={isProcessing}
              >
                ยกเลิก
              </Button>
              <Button
                size="lg"
                className="bg-blue-600 hover:bg-blue-700 text-white font-medium"
                onClick={executeBatchSave}
                disabled={isProcessing || !hasReviewChanges}
              >
                {isProcessing ? 'กำลังบันทึก...' : 'ยืนยันการบันทึก'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
};
