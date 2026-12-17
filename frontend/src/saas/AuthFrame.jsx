import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import { signupHref, signupPlanId } from './signupIntent';
import { IS_COMMERCIAL_DEPLOYMENT } from './release';
import { PRODUCT_HELP_LINKS } from './productLinks';
import { HomeBrand, HomeHeadline, HomeScreens } from './HomeOpening';
import './homeEditorial.css';
import './homeAccount.css';

export function SignupFrame({ title, description, children, signIn = false, phoneSignIn = false, showOverview = false, plan }) {
  useEffect(() => {
    const previous = document.title;
    document.title = title + ' · Studio X OS';
    return () => { document.title = previous; };
  }, [title]);
  const destination = signIn ? signupHref(plan) : '/studio-os/login' + (signupPlanId(plan) ? '?plan=' + plan : '');
  const guides = <>
    <a className="xh-account-back" href="/studio-os/docs">Guides</a>
    <a className="xh-account-back" href="/studio-os#questions">FAQs</a>
  </>;
  return <div className={phoneSignIn ? 'xh xh-account xh-phone-login' : 'xh xh-account'}>
    <header className="xh-head xh-wrap">
      <HomeBrand href="/studio-os" symbolOnly={phoneSignIn}/>
      {!phoneSignIn && <>
        {guides}
        <Link className="xh-btn" to={destination}>{signIn ? 'Create a studio' : 'Sign in'} <ArrowUpRight size={16}/></Link>
      </>}
    </header>
    <main className="xh-wrap xh-account-main">
      <div className="xh-intro">
        <h1 className={showOverview ? 'xh-access-title' : undefined}>{showOverview ? <HomeHeadline/> : title}</h1>
        {description && <p>{description}</p>}
        {!phoneSignIn && <HomeScreens/>}
      </div>
      <div className="xh-account-body">
        {children}
        {IS_COMMERCIAL_DEPLOYMENT && <p className="xh-activity-note">The Studio X OS platform administrator can review your sign-in times and estimated daily activity for the last 30 days.</p>}
      </div>
    </main>
    <footer className="xh-wrap xh-foot">
      {!phoneSignIn && <a className="xh-brand" href="/studio-os">Studio X OS</a>}
      <nav aria-label="Legal and support">
        {phoneSignIn && guides}
        <a href={PRODUCT_HELP_LINKS.privacy}>Privacy</a>
        <a href={PRODUCT_HELP_LINKS.terms}>Terms</a>
        <a href={PRODUCT_HELP_LINKS.support}>Contact support</a>
      </nav>
      {signIn && <small className="xh-origin"><span aria-hidden="true">🇮🇳</span> Made in India</small>}
    </footer>
  </div>;
}

export function PasswordField({ value, onChange, name = 'password', minLength = 12, label = 'Password', autoComplete = 'new-password', description, labelAction }) {
  const inputId = useId();
  const helpId = description ? inputId + '-help' : undefined;
  const [visible, setVisible] = useState(false);
  return <div className="saas-field">
    <label htmlFor={inputId}>{label}</label>
    <div className="saas-password">
      <input id={inputId} name={name} type={visible ? 'text' : 'password'} value={value} onChange={onChange} minLength={minLength} maxLength={256} required autoComplete={autoComplete} aria-describedby={helpId} />
      <button type="button" onClick={() => setVisible(previous => !previous)} aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button>
    </div>
    {labelAction}
    {description && <p id={helpId} className="saas-form-help">{description}</p>}
  </div>;
}
