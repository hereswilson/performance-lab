import { createDiffSnapshotWorkload } from "../modules/synthetic-controls/PublicAPI/index.ts"
import { mutateSyntheticFile } from "../infrastructure/synthetic-repo.ts"

export const diffSnapshotWorkload = createDiffSnapshotWorkload({ mutateSyntheticFile })
