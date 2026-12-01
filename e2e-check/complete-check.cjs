/**
 * Completes a GitHub check run with debug logging.
 */
module.exports = async ({ github, context, core }) => {
    core.info("### E2E CHECK — complete-check starting");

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

    const project = process.env.PROJECT ?? "";
    const previewUrl = process.env.PREVIEW_URL ?? "";
    const jobStatus = (process.env.JOB_STATUS || "").toLowerCase();
    const conclusion = jobStatus === "success" ? "success" : "failure";

    core.info(`Owner: ${owner}`);
    core.info(`Repo: ${repo}`);
    core.info(`Run ID: ${runId}`);
    core.info(`Job Name: ${jobName}`);
    core.info(`Runner Name: ${runnerName}`);
    core.info(`Run Attempt: ${runAttempt}`);
    core.info(`Project: ${project}`);
    core.info(`Preview URL: ${previewUrl}`);
    core.info(`Job Status: ${jobStatus}`);
    core.info(`Conclusion: ${conclusion}`);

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
        core.info("Fetching job list…");

        /**
         * Every page (the API returns 30 jobs by default), so a shard on a
         * later page can't slip past the single-match check.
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

        return match?.html_url ?? runUrl;
    }

    /**
     * The job URL only picks the check's link. A lookup that still fails
     * after github-script's retries links the run, and the check is still
     * completed below. A failed update still fails the step.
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

    const summary = [
        `**Workflow:** ${context.workflow}`,
        `**Job:** ${jobName}`,
        `**Run:** ${runUrl}`,
        `**Project:** ${project}`,
        `**Preview URL:** ${previewUrl}`,
        `**Report Artifact:** ${project}-playwright-report`,
    ].join("\n");

    core.info("Updating check run to completed:");
    core.info(JSON.stringify({ conclusion, details_url }, null, 2));

    try {
        await github.rest.checks.update({
            owner,
            repo,
            check_run_id: checkRunId,
            status: "completed",
            completed_at: new Date().toISOString(),
            conclusion,
            details_url,
            output: { title: "E2E Tests", summary },
        });
        core.info("✔ Check updated to completed");
    } catch (err) {
        core.error("❌ Failed to update check run");
        core.error(err);
        throw err;
    }
};
