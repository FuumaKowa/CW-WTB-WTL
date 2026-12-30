{
  let previous;
  async function guide() {
    const dashboard = main.querySelector('.overview-columns');
    const meta = main.querySelector('.case-meta') || dashboard;
    if (!meta || previous === meta) return;
    previous = meta;
    const { step, id, copy, reference } = await (await fetch('/guide')).json();

    if (!meta.isConnected) return;
    if (dashboard) {
      const link = document.createElement('a');
      link.href = caseHref(id);
      link.className = 'button';
      link.textContent = 'Open Aina’s guided demo';
      main.querySelector('.page-head').append(link);
      return;
    }
    if (!location.hash.includes(id)) return;
    const card = document.createElement('section');
    card.className = 'card card-body';
    const [title, info, button] = [
      [],
      [
        'Check the owner’s request',
        'Read Aina’s message below. She owns the apartment, wants RM1,400 a month and allows ads and photos. Choose WTL (wants to let) for rentals. WTS is for sales. In this exercise, the button fills in her identity, property, agency terms and consent evidence, registers the case and saves a sample image. In real work, verify each item first.',
        'Register Aina’s demo rental',
      ],
      [
        'Prepare the ad',
        'Registration saved under ' +
          reference +
          '. Open WTS / WTL details below to check the rent and location. The button simulates contact and Drive checks, approves a placeholder image for practice and runs the draft generator. Allow a few seconds.',
        'Prepare demo materials',
      ],
      [
        'Review the draft',
        'The draft is ready. Use the button to fill the practice review. Check the rent and location in Marketing copy. In Creative decision choose Approved, then click Save creative review. If anything is wrong, use Changes Requested to keep publication locked.',
        'Fill practice review',
      ],
      [
        'Record the listing',
        'Your approval unlocked Stage 4. The button fills a fictional platform, link and evidence. Choose Published under Publication status, then click Save publication record. In real work, do this only after confirming the ad is live.',
        'Fill practice publication',
      ],
      [
        'Case complete',
        'You registered Aina’s rental, prepared the materials, approved the ad and saved a publication record. Open Stage 4 below to see the evidence. No ad was posted. The next task in real work is a result report.',
        'Show saved record',
      ],
    ][step];
    card.innerHTML =
      '<p class="small">GUIDED PRACTICE &nbsp; / &nbsp; ' +
      (step === 5 ? '4 OF 4 COMPLETE' : 'STAGE ' + step + ' OF 4') +
      ' &nbsp; / &nbsp; DEMO ONLY</p><h2>' +
      title +
      '</h2><p>' +
      info +
      '</p><button type="button" class="button">' +
      button +
      '</button>';
    meta.after(card);
    card.querySelector('button').onclick = async function () {
      if (step <= 2) {
        this.disabled = true;
        this.textContent = step === 1 ? 'Registering…' : 'Preparing materials…';
        const result = await fetch('/guide', { method: 'POST', headers: { 'x-step': String(step) } });
        if (result.ok) location.reload();
        else this.textContent = 'Could not save. Refresh to check progress.';
        return;
      }
      const panel = main.querySelector('[data-section="stage' + Math.min(4, step) + '"]');
      if (!panel) { this.textContent = 'Complete case registration and checks first.'; return; }
      panel.open = true;
      const form = panel.querySelector('form');
      const values =
        step === 3
          ? {
              adDraft: copy,
              photoReview: 'Sample image only. Training exercise.',
              posterReview: 'Simulated poster for practice only.',
            }
          : step === 4
            ? {
                platform: 'Demo portal',
                url: 'https://example.invalid/aina-rental',
                evidence: 'Simulated listing only. No live ad.',
              }
            : {};
      for (const [key, value] of Object.entries(values))
        if (!form.elements[key].value) form.elements[key].value = value;
      if (step !== 5) {
        const tip = document.createElement('p');
        tip.className = 'notice';
        tip.textContent =
          step === 3
            ? 'Check the draft. Choose Approved and click Save creative review.'
            : 'Choose Published and click Save publication record.';
        if (!panel.querySelector('.practice-tip')) {
          tip.classList.add('practice-tip');
          form.before(tip);
        }
      }
      panel.scrollIntoView({ block: 'start' });
    };
    if (step >= 3) card.scrollIntoView({ block: 'center' });
  }
  new MutationObserver(guide).observe(main, { subtree: true, childList: true });
  guide();
}
