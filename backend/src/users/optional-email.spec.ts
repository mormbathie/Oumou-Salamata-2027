import { placeholderEmail, reachableEmail, shownEmail } from './users.service';

describe('e-mail facultatif', () => {
  it('donne une adresse réservée, jamais utilisée pour envoyer, aux comptes sans e-mail', () => {
    expect(placeholderEmail(' Moussa.Diop ')).toBe('moussa.diop@sans-email.invalid');
    expect(reachableEmail(placeholderEmail('moussa'))).toBeNull();
  });

  it('affiche cette adresse comme vide et garde les vraies adresses', () => {
    expect(shownEmail('moussa@sans-email.invalid')).toBe('');
    expect(shownEmail('awa@gmail.com')).toBe('awa@gmail.com');
    expect(shownEmail(null)).toBe('');
  });
});
