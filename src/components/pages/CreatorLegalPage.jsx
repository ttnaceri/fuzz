import { Link, useParams } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';

export default function CreatorLegalPage({ privacy = false }) {
  const { type = 'merchant' } = useParams();
  const { t } = useLanguage();
  const isDeveloper = type === 'developer';
  const headingKey = privacy
    ? 'discover.privacyTitle'
    : isDeveloper
      ? 'discover.developerTermsTitle'
      : 'discover.merchantTermsTitle';
  const paragraphKeys = privacy
    ? ['discover.privacyDraft1', 'discover.privacyDraft2', 'discover.privacyDraft3', 'discover.privacyDraft4']
    : isDeveloper
      ? ['discover.developerTerms1', 'discover.developerTerms2', 'discover.developerTerms3', 'discover.developerTerms4']
      : ['discover.merchantTerms1', 'discover.merchantTerms2', 'discover.merchantTerms3', 'discover.merchantTerms4'];

  return (
    <div className="page creator-legal">
      <h1 className="page-title">{t(headingKey)}</h1>
      <p className="discover-page__note" role="note">{t('discover.legalDraftNotice')}</p>
      {paragraphKeys.map((key) => <p key={key}>{t(key)}</p>)}
      <Link to={`/${isDeveloper ? 'developer' : 'merchants'}`} className="btn btn-secondary">
        {t('discover.backToApplication')}
      </Link>
    </div>
  );
}
