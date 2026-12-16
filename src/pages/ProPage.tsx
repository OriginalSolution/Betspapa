import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adsOnAndroid, showTestRewarded } from '../lib/ads';
import { fallbackPlans, buyPlan, loadPlayPrices, redeemOwnerCode, restorePlans, type PlanPrice } from '../lib/playBilling';
import { FREE_FOLLOW_LIMIT, hasPro, isOwnerGrant, loadEntitlement, saveReward, type ProProductId } from '../lib/proAccess';
import { ADS_ENABLED, proUiOn } from '../lib/proFlag';
import { playTierPhrase } from '../lib/pickCodes';

export function ProPage() {
  const [plans, setPlans] = useState<PlanPrice[]>(fallbackPlans);
  const [pro, setPro] = useState(() => hasPro());
  const [owner, setOwner] = useState(() => isOwnerGrant(loadEntitlement()));
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const android = adsOnAndroid();
  useEffect(() => {
    if (!proUiOn()) return;
    void loadPlayPrices().then(setPlans);
  }, []);
  if (!proUiOn()) {
    return (
      <div className="empty">
        <h2>Pro is not on</h2>
        <p>Nothing here is for sale.</p>
        <Link to="/more" className="btn">
          Back to More
        </Link>
      </div>
    );
  }

  const buy = async (id: ProProductId) => {
    setBusy(true);
    setNote('');
    try {
      const row = await buyPlan(id);
      if (!row) setNote('Play did not confirm that purchase. If you were charged, open this screen again in a minute and tap Restore purchases.');
      else {
        setPro(true);
        setNote('Pro is on for this Google account.');
      }
    } catch {
      setNote('Play did not confirm that purchase.');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    setBusy(true);
    setNote('');
    try {
      if (isOwnerGrant(loadEntitlement())) {
        setPro(true);
        setOwner(true);
        setNote('Owner Pro is on for this install. It does not expire.');
        return;
      }
      const row = await restorePlans();
      setPro(Boolean(row) || hasPro());
      setNote(row ? 'Purchases restored.' : 'No active Pro purchase was found.');
    } catch {
      setNote('Google Play could not be reached. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };
  const redeem = async () => {
    setBusy(true);
    setNote('');
    try {
      const result = await redeemOwnerCode(email, code);
      if (!result.ok) {
        setNote(
          result.reason === 'slow'
            ? 'Too many tries. Wait a few minutes and try again.'
            : result.reason === 'unavailable'
              ? 'Betspapa could not check the code yet. Try again after the next update.'
              : result.reason === 'unreachable'
                ? 'Betspapa could not check the code. Try again in a moment.'
                : 'That code was not accepted.',
        );
        return;
      }
      setCode('');
      setOwner(true);
      setPro(true);
      setNote('Owner Pro is on for this install. It does not expire.');
    } finally {
      setBusy(false);
    }
  };
  const watch = async () => {
    const rewarded = await showTestRewarded();
    if (!rewarded) {
      setNote('The video did not finish, so no extra code was added.');
      return;
    }
    saveReward('reward');
    setNote('One extra Pro code is open for today.');
  };

  return (
    <div className="stack pro-screen">
      <button type="button" className="btn btn-quiet pro-close" onClick={() => window.history.back()}>
        Close
      </button>
      {android ? (
        <p className="pro-note">Prices come from Google Play. {plans.some((plan) => plan.fromPlay) ? 'These are Play’s prices for this phone.' : 'Play’s price shows here when the store answers. Until then the approved Ghana prices are shown.'}</p>
      ) : (
        <p className="pro-note">Betspapa Pro is available in the Android app. There is no purchase on the website.</p>
      )}
      <section className="pro-prices" aria-label="Pro prices">
        {plans.map((plan) => (
          <p key={plan.id}>
            {plan.price} / {plan.period}
            {android && (
              <button type="button" className="btn" disabled={busy || pro} onClick={() => void buy(plan.id)}>
                {pro ? 'Pro is on' : 'Subscribe with Play'}
              </button>
            )}
          </p>
        ))}
        {android && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void restore()}>
            Restore purchases
          </button>
        )}
        <p className="pro-note">Each price is for that period. A year is not shown as a monthly price. A subscription renews automatically until cancelled.</p>
        <p className="pro-note">Cancel in Google Play: open your profile photo, then Payments and subscriptions, then Subscriptions.</p>
        <p className="pro-note">
          <a href="https://play.google.com/store/account/subscriptions?package=com.betspapa.scores">Manage subscription</a>
        </p>
      </section>
      <section className="pro-owner" aria-label="Owner code">
        <h2>Owner code</h2>
        {owner ? (
          <p className="pro-note">Owner Pro is on for this install. It does not expire. Codes and Expert are open. This was not a Google Play charge.</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void redeem();
            }}
          >
            <p className="pro-note">Enter the owner email and the owner code. This is not a Google Play purchase and it is not charged. Pro stays on for this install, including Codes and Expert, and it does not expire.</p>
            <label>
              Email
              <input
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label>
              Code
              <input
                type="text"
                name="owner-code"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </label>
            <button type="submit" className="btn" disabled={busy || !email.trim() || !code.trim()}>
              Turn on Pro
            </button>
          </form>
        )}
      </section>
      {note && <p className="pro-note">{note}</p>}
      <div className="pro-limits">
        <section>
          <h2>Free</h2>
          <p>{playTierPhrase('Scores, alerts, and today’s 80%+ picks.')} Up to {FREE_FOLLOW_LIMIT} follows.</p>
        </section>
        <section>
          <h2>Pro</h2>
          <p>{playTierPhrase('100% and 90%+ tiers')}, the Codes tab, unlimited follows, saved filters, lineup alerts, and no ads. Expert needs the yearly plan.</p>
        </section>
      </div>
      {ADS_ENABLED && android && !pro && (
        <button type="button" className="ad-slot ad-opt" onClick={() => void watch()}>
          Watch a short video for one extra Pro code today
        </button>
      )}
    </div>
  );
}
