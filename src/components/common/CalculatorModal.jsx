import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../context/useLanguage.js';
import { calculateExpression } from '../utils/calculator.js';
import Modal from './Modal.jsx';

const BUTTONS = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '(', '+', ')', '÷', 'C', '='];

export default function CalculatorModal({ open, onClose }) {
  const { t, lang } = useLanguage();
  const [expression, setExpression] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  const evaluate = () => {
    try {
      setResult(new Intl.NumberFormat(lang, { maximumFractionDigits: 10 }).format(
        calculateExpression(expression),
      ));
      setError('');
    } catch (evaluationError) {
      setResult('');
      setError(evaluationError.message === 'DIVISION_BY_ZERO'
        ? t('calculator.divisionByZero')
        : t('calculator.invalidExpression'));
    }
  };

  const pressButton = (value) => {
    if (value === 'C') {
      setExpression('');
      setResult('');
      setError('');
    } else if (value === '=') {
      evaluate();
    } else {
      setExpression((current) => `${current}${value === '÷' ? '/' : value}`);
      setResult('');
      setError('');
    }
  };

  return (
    <Modal open={open} title={t('calculator.title')} onClose={onClose}>
      <div className="calculator" data-calculator>
        <label className="form-label" htmlFor="fuzz-calculator-expression">
          {t('calculator.expression')}
        </label>
        <input
          ref={inputRef}
          id="fuzz-calculator-expression"
          className="form-input calculator__input"
          value={expression}
          onChange={(event) => {
            setExpression(event.target.value);
            setResult('');
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              evaluate();
            }
          }}
          aria-describedby="fuzz-calculator-result"
          autoComplete="off"
          inputMode="decimal"
        />
        <div id="fuzz-calculator-result" className="calculator__result" aria-live="polite">
          {error || (result ? `${t('calculator.result')}: ${result}` : '\u00a0')}
        </div>
        <div className="calculator__keys">
          {BUTTONS.map((button) => (
            <button
              type="button"
              key={button}
              className={`btn ${button === '=' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => pressButton(button)}
              aria-label={button === '=' ? t('calculator.equals') : button}
            >
              {button}
            </button>
          ))}
        </div>
        <p className="calculator__hint">{t('calculator.shortcutHint')}</p>
      </div>
    </Modal>
  );
}
