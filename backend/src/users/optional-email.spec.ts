import { accountEmail, placeholderEmail, shownEmail } from './account-email';

describe('e-mail facultatif', () => {
  it('donne une adresse réservée, jamais utilisée pour envoyer, aux comptes sans e-mail', () => {
    expect(placeholderEmail(' Moussa.Diop ')).toBe('moussa.diop@sans-email.invalid');
    expect(accountEmail('', 'moussa')).toBe('moussa@sans-email.invalid');
    expect(accountEmail(' Awa@Gmail.com ', 'awa')).toBe('awa@gmail.com');
    expect(() => accountEmail('pas-une-adresse', 'x')).toThrow();
  });

  it('affiche cette adresse comme vide et garde les vraies adresses', () => {
    expect(shownEmail('moussa@sans-email.invalid')).toBe('');
    expect(shownEmail('awa@gmail.com')).toBe('awa@gmail.com');
    expect(shownEmail(null)).toBe('');
  });
});
