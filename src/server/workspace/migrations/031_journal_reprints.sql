-- Each reprint owns one chapter and carries only the remaining untried genres.
ALTER TABLE journal_jobs
    ADD COLUMN reprint_edition_id uuid REFERENCES journal_editions(id) DEFERRABLE INITIALLY DEFERRED,
    ADD COLUMN reprint_genres text[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT journal_reprint_scope CHECK (
        (reprint_edition_id IS NULL AND cardinality(reprint_genres) = 0)
        OR (reprint_edition_id IS NOT NULL AND kind = 'generate' AND cardinality(reprint_genres) BETWEEN 1 AND 3
            AND reprint_genres <@ ARRAY['landscape','portrait','street']::text[])
    );
CREATE UNIQUE INDEX journal_single_reprint_per_chapter ON journal_jobs(reprint_edition_id, (reprint_genres[1]))
    WHERE reprint_edition_id IS NOT NULL;
