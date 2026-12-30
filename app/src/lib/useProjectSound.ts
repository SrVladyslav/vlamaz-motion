/** The sound plan of the open project, for the views that show it. */
import { useMemo } from "react";
import { timelineCues } from "./sfx";
import { planProject, type ProjectSound } from "./sound/project";
import { useStore } from "./store";

/**
 * Null when there is nothing to show: sound design is off and no component has a sound of its own. While it is off,
 * only the component sounds are listed (the others would not be heard).
 */
export function useProjectSound(): ProjectSound | null {
  const project = useStore((s) => s.project);
  const events = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEffects);
  const styles = useStore((s) => s.styles);
  return useMemo(() => {
    if (!project) return null;
    const on = !!project.soundDesign?.enabled;
    if (!on && !timelineCues(project, events, shared).length) return null;
    const sound = planProject(project, events, shared, styles);
    return on ? sound : { ...sound, cues: sound.cues.filter((c) => c.source === "component") };
  }, [project, events, shared, styles]);
}
