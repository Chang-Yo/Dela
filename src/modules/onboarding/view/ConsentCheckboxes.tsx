import { useId } from 'react';
import { Checkbox } from '../../../ui/checkbox';
import { cn } from '../../../ui/lib/cn';
import { browserClient } from '../../browser/view';
import { legalLinks } from '../../settings/contract';

type ConsentCheckboxesProps = {
  termsChecked: boolean;
  riskChecked: boolean;
  onTermsChange: (checked: boolean) => void;
  onRiskChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  checkboxClassName?: string;
};

const linkClass =
  'rounded-chip font-medium text-ink underline underline-offset-4 transition-colors hover:text-accent-ink';

function ExternalLegalLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      className={linkClass}
      href={href}
      onClick={(event) => {
        if (!window.dela) return;
        event.preventDefault();
        void browserClient.openExternal(href);
      }}
      rel="noreferrer"
      target="_blank"
    >
      {children}
    </a>
  );
}

/** 方案 A 双勾选：协议链接与 label 同级，点击外链不误触勾选。 */
export function ConsentCheckboxes({
  termsChecked,
  riskChecked,
  onTermsChange,
  onRiskChange,
  disabled = false,
  className,
  checkboxClassName,
}: ConsentCheckboxesProps) {
  const termsId = useId();
  const riskId = useId();

  return (
    <div className={cn('grid gap-2.5 text-left text-xs leading-relaxed text-ink-2', className)}>
      <div className="flex items-start gap-2.5">
        <Checkbox
          checked={termsChecked}
          className={cn('mt-0.5', checkboxClassName)}
          disabled={disabled}
          id={termsId}
          onCheckedChange={(value) => onTermsChange(value === true)}
        />
        <span>
          <label className="cursor-pointer select-none" htmlFor={termsId}>
            我已阅读并同意
          </label>
          <ExternalLegalLink href={legalLinks.terms}>《使用条款》</ExternalLegalLink>
          <label className="cursor-pointer select-none" htmlFor={termsId}>
            与
          </label>
          <ExternalLegalLink href={legalLinks.privacy}>《隐私条款》</ExternalLegalLink>
        </span>
      </div>
      <div className="flex items-start gap-2.5">
        <Checkbox
          checked={riskChecked}
          className={cn('mt-0.5', checkboxClassName)}
          disabled={disabled}
          id={riskId}
          onCheckedChange={(value) => onRiskChange(value === true)}
        />
        <label className="cursor-pointer select-none" htmlFor={riskId}>
          我知悉 Dela 为独立第三方工具（非学校官方），且 Agent
          可在本机直接执行命令与读写文件，相关操作后果由我自行确认与承担
        </label>
      </div>
    </div>
  );
}
