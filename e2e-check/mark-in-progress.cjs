/**
 * CommonJS module loaded by actions/github-script via `require()`
 * Finds the job HTML URL and updates the check to "in_progress".
 */
module.exports = async ({ github, context, core }) => {
    core.info("### E2E CHECK — mark-in-progress starting");

    const checkRunId = Number(process.env.CHECK_RUN_ID);
    if (!checkRunId) throw new Error("CHECK_RUN_ID is missing");

    const owner = context.repo.owner;
    const repo = context.repo.repo;
    const runId = context.runId;
    const jobName = context.job;
    const runnerName = process.env.RUNNER_NAME;
    const runAttempt = Number(
        context.runAttempt ?? process.env.GITHUB_RUN_ATTEMPT ?? 1
    );
    const runUrl = `https://github.com/${owner}/${repo}/actions/runs/${runId}`;

    core.info(`Owner: ${owner}`);
    core.info(`Repo: ${repo}`);
    core.info(`Run ID: ${runId}`);
    core.info(`Job Name: ${jobName}`);
    core.info(`Runner Name: ${runnerName}`);
    core.info(`Run Attempt: ${runAttempt}`);

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    /**
     * A matrix job is listed as `<job> (<matrix values>)`, which
     * `context.job` doesn't include, so the exact name match misses every
     * shard. The shard in progress on this runner is this job, but a
     * repo-level and an org-level runner can share a name, so it only
     * counts when no other shard matches too.
     */
    const findThisMatrixJob = (jobs) => {
        if (!runnerName) return undefined;
        const shards = jobs.filter(
            (j) =>
                j.runner_name === runnerName &&
                j.status === "in_progress" &&
                j.name.startsWith(`${jobName} (`)
        );
        return shards.length === 1 ? shards[0] : undefined;
    };

    async function findJobUrl() {
        for (let i = 0; i < 5; i++) {
            core.info(`Polling GitHub jobs (attempt ${i + 1})…`);

            /**
             * Every page (the API returns 30 jobs by default), so a shard
             * on a later page can't slip past the single-match check.
             */
            const jobs = await github.paginate(
                github.rest.actions.listJobsForWorkflowRun,
                {
                    owner,
                    repo,
                    run_id: runId,
                    filter: "latest",
                    per_page: 100,
                }
            );

            core.info("Jobs returned:");
            core.info(
                JSON.stringify(
                    jobs.map((j) => ({
                        id: j.id,
                        name: j.name,
                        attempt: j.run_attempt,
                        status: j.status,
                        runner: j.runner_name,
                        url: j.html_url,
                    })),
                    null,
                    2
                )
            );

            const match =
                jobs.find(
                    (j) =>
                        j.name === jobName &&
                        (j.run_attempt ?? runAttempt) === runAttempt
                ) ||
                jobs.find((j) => j.name === jobName) ||
                findThisMatrixJob(jobs);

            if (match && match.html_url) {
                core.info(`Matched job ${match.id} (${match.name})`);
                return match.html_url;
            }

            await delay(1000);
        }

        core.info("⚠️ Job not found, falling back to run URL");
        return runUrl;
    }

    /**
     * The job URL only picks the check's link. A lookup that still fails
     * after github-script's retries links the run instead of failing the job.
     */
    const details_url = await findJobUrl().catch((err) => {
        const reason = err?.status
            ? `HTTP ${err.status}: ${err.message}`
            : (err?.message ?? err);
        core.warning(
            `Could not look up this job's URL (${reason}); linking the run instead.`
        );
        return runUrl;
    });

    core.info(`Updating check ${checkRunId} → in_progress`);
    core.info(`details_url = ${details_url}`);

    try {
        await github.rest.checks.update({
            owner,
            repo,
            check_run_id: checkRunId,
            status: "in_progress",
            started_at: new Date().toISOString(),
            details_url,
        });
        core.info("✔ Check updated to in_progress");
    } catch (err) {
        core.error("❌ Failed to update check run");
        core.error(err);
        throw err;
    }
};
