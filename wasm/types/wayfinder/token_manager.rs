use crate::types::wayfinder::GridOffset3D;
use std::collections::HashSet;

/// The grid spaces occupied by tokens that the moving token may not enter.
///
/// Tokens move all the time, so this is built for each search from the offsets the caller passes and never cached.
#[derive(Debug, Default)]
pub struct TokenManager {
    blocked: HashSet<GridOffset3D>,
    depth: i32,
}

impl TokenManager {
    /// Create the manager from the blocked offsets and the depth of the moving token in grid units.
    pub fn new(blocked: Vec<GridOffset3D>, depth: f64) -> Self {
        // Foundry rounds the depth to the nearest multiple of 0.5 and occupies at least one grid space vertically
        let depth = ((depth * 2.0).round() / 2.0).max(0.5).ceil() as i32;

        TokenManager { blocked: blocked.into_iter().collect(), depth }
    }

    /// Does the moving token overlap a blocked grid space when it occupies the given offsets?
    /// Each offset is the bottom of a column that is as high as the moving token is deep.
    pub fn check_collisions(&self, offsets: Vec<GridOffset3D>) -> bool {
        if self.blocked.is_empty() {
            return false;
        }

        offsets.into_iter().any(|GridOffset3D { i, j, k }| {
            (k..(k + self.depth)).any(|k| self.blocked.contains(&GridOffset3D { i, j, k }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offset(i: i32, j: i32, k: i32) -> GridOffset3D {
        GridOffset3D { i, j, k }
    }

    #[test]
    fn nothing_is_blocked_without_blockers() {
        let token_manager = TokenManager::new(Vec::new(), 1.0);
        assert!(!token_manager.check_collisions(vec![offset(0, 0, 0)]));
    }

    #[test]
    fn any_overlapping_space_of_the_shape_collides() {
        let token_manager = TokenManager::new(vec![offset(1, 1, 0)], 1.0);
        assert!(token_manager.check_collisions(vec![
            offset(0, 0, 0),
            offset(0, 1, 0),
            offset(1, 0, 0),
            offset(1, 1, 0)
        ]));
        assert!(!token_manager.check_collisions(vec![offset(0, 0, 0), offset(0, 1, 0)]));
    }

    #[test]
    fn depth_reaches_blockers_above() {
        let blocked = vec![offset(0, 0, 1)];
        assert!(!TokenManager::new(blocked.clone(), 1.0).check_collisions(vec![offset(0, 0, 0)]));
        assert!(TokenManager::new(blocked, 2.0).check_collisions(vec![offset(0, 0, 0)]));
    }

    #[test]
    fn blockers_below_do_not_collide() {
        let token_manager = TokenManager::new(vec![offset(0, 0, 0)], 2.0);
        assert!(!token_manager.check_collisions(vec![offset(0, 0, 1)]));
    }
}
