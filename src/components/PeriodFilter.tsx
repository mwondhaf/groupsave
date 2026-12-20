import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { t } from '../i18n'
import { PERIODS, type Period } from '../lib/filters'

/** Period switch (all time, today, 7/30/90 days, 1 year). */
export default function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="overflow-x-auto pb-1">
      <ToggleGroup
        value={[value]}
        onValueChange={(next) => onChange((next[0] as Period | undefined) ?? 'all')}
        variant="outline"
        size="sm"
        aria-label={t('filter.period')}
      >
        {PERIODS.map((p) => (
          <ToggleGroupItem key={p} value={p} aria-label={t(`period.${p}`)}>{t(`period.${p}`)}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
