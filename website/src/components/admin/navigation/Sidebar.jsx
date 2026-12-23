import CustomerBanner from '../banners/CustomerBanner.jsx';
import React, { useMemo, useState, useEffect, useRef } from "react";
import { NavLink, useParams, useLocation } from "react-router-dom";
import { Search, ArrowLeft, ChevronDown, ChevronRight, Menu, X } from "lucide-react";
import supabase from "../../helper/SupabaseClients";
import styles from "./Sidebar.module.css";
import { selectedInstituteNavigation } from "../../../lib/selectedInstitute.js";
import { usePortalProfile } from "../../../lib/portalProfile.js";
import {
    getAdminAreaPath,
    getAdminCollegePath,
    getAdminFloorPath,
} from "../routing/AdminRouteUtils";
import {
    fetchCampusNavigation,
    filterCampusNavigation,
    getSearchTokens,
} from "./SidebarData";

const Sidebar = () => {
    const profile = usePortalProfile();
    const location = useLocation();
    const expandedPath = useRef(null);
    const {
        collegeId: urlCollegeId,
        buildingId: urlAreaId,
    } = useParams();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [colleges, setColleges] = useState([]);
    const [expandedColleges, setExpandedColleges] = useState({});
    const [expandedAreas, setExpandedAreas] = useState({});

    useEffect(() => {
        let active = true;
        const fetchEverything = async () => {
            try {
                setLoading(true);
                setLoadError('');
                setColleges([]);
                const formatted = await fetchCampusNavigation(supabase);
                if (!active) return;

                setColleges(formatted);
            } catch {
                if (active) { setColleges([]); setLoadError('Locations could not load. Refresh to try again.'); }
            } finally {
                if (active) setLoading(false);
            }
        };

        fetchEverything();
        return () => { active = false; };
    }, [profile?.id, profile?.role, profile?.assigned_institute]);

    useEffect(() => {
        if (!colleges.length) return;
        const path = `${urlCollegeId || ''}:${urlAreaId || ''}`;
        if (expandedPath.current === path) return;
        expandedPath.current = path;
        if (urlCollegeId) {
            setExpandedColleges(previous => ({ ...previous, [urlCollegeId]: true }));
            if (urlAreaId) setExpandedAreas(previous => ({ ...previous, [`${urlCollegeId}-${urlAreaId}`]: true }));
        } else setExpandedColleges(previous => ({ ...previous, [colleges[0].id]: true }));
    }, [colleges, urlCollegeId, urlAreaId]);

    const toggleCollege = (id) => setExpandedColleges(p => ({ ...p, [id]: !p[id] }));
    const toggleArea = (id) => setExpandedAreas(p => ({ ...p, [id]: !p[id] }));
    const handleSelection = () => { setQuery(""); setMobileOpen(false); };
    const handleBranchSelection = (event, isOpen, setExpanded, id, nextPath) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Keep the explicit dropdown choice when the selected overview changes.
        expandedPath.current = nextPath;
        setExpanded(previous => ({ ...previous, [id]: !isOpen }));
        setQuery("");
        if (!isOpen) setMobileOpen(false);
    };
    const tokens = useMemo(() => getSearchTokens(query), [query]);
    const visibleColleges = useMemo(
        () => filterCampusNavigation(selectedInstituteNavigation(colleges, { instituteOrAreaId: urlCollegeId, buildingId: urlAreaId }), tokens),
        [colleges, tokens, urlCollegeId, urlAreaId]
    );

    return (
        <>
            <button className={styles.mobileToggle} onClick={() => setMobileOpen(!mobileOpen)}>
                {mobileOpen ? <X size={20} /> : <Menu size={20} />}
                <span>{mobileOpen ? "Close" : "Search"}</span>
            </button>

            <div className={`${styles.sidebar} ${!mobileOpen ? styles.retracted : ""}`} data-page-loading={loading}>
                <div className={styles.sidebarHeader}>
                    <div className={styles.navigationControls}>
                        {profile?.role === 'checkit_admin' && (
                            <NavLink to="/institutes" state={{ returnTo: `${location.pathname}${location.search}${location.hash}` }} className={styles.backToInstitutes} onClick={handleSelection} aria-label="Back to system admin" title="Back to system admin" data-institute-back>
                                <ArrowLeft size={16} aria-hidden="true" />
                            </NavLink>
                        )}
                    </div>
                    <div className={styles.searchContainer}>
                        <Search size={18} className={styles.searchIcon} />
                        <input
                            type="text"
                            placeholder='Search'
                            className={styles.searchInput}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                    </div>
                </div>

                <div className={styles.navigationTree}>
                    {loadError && <p role="alert">{loadError}</p>}
                    {loading ? (
                        <div style={{ padding: '20px', color: '#666' }}>Loading locations...</div>
                    ) : (
                        visibleColleges.map((college) => {
                            const isCollegeOpen = tokens.length > 0 || !!expandedColleges[college.id];
                            return (
                                <div key={college.id} className={styles.navGroup}>
                                    <div className={styles.navHeader}>
                                        <button
                                            type="button"
                                            className={styles.expandButton}
                                            onClick={() => toggleCollege(college.id)}
                                            aria-label={`${isCollegeOpen ? "Collapse" : "Expand"} ${college.instituteName}`}
                                        >
                                            {isCollegeOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        </button>
                                        <NavLink
                                            end
                                            to={getAdminCollegePath(college.id)}
                                            aria-expanded={isCollegeOpen}
                                            onClick={event => handleBranchSelection(event, isCollegeOpen, setExpandedColleges, college.id, `${college.id}:`)}
                                            className={({ isActive }) => `${styles.collegeLink} ${isActive ? styles.activeCollege : ""}`}
                                        >
                                            {college.instituteName}
                                        </NavLink>
                                    </div>

                                    {isCollegeOpen && (
                                        <div className={`${styles.navGroup} ${styles.buildingGroup}`}>
                                            {college.areas.map((area) => {
                                                const areaKey = `${college.id}-${area.id}`;
                                                const isAreaOpen = tokens.length > 0 || !!expandedAreas[areaKey];

                                                return (
                                                    <div key={areaKey}>
                                                        <div className={styles.buildingHeaderWrapper}>
                                                            <button
                                                                type="button"
                                                                className={styles.buildingExpandButton}
                                                                onClick={() => toggleArea(areaKey)}
                                                                aria-label={`${isAreaOpen ? "Collapse" : "Expand"} ${area.name}`}
                                                            >
                                                                {isAreaOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                                            </button>
                                                            <NavLink
                                                                end
                                                                to={getAdminAreaPath(college.id, area.id)}
                                                                aria-expanded={isAreaOpen}
                                                                onClick={event => handleBranchSelection(event, isAreaOpen, setExpandedAreas, areaKey, `${college.id}:${area.id}`)}
                                                                className={({ isActive }) => `${styles.buildingLink} ${isActive ? styles.activeBuilding : ""}`}
                                                            >
                                                                {area.name}
                                                            </NavLink>
                                                        </div>

                                                        {isAreaOpen && (
                                                            <div className={styles.floorList}>
                                                                {area.corridors.map((corridor) => (
                                                                    <div key={corridor.id} className={styles.floorGroup}>
                                                                        <NavLink
                                                                            to={getAdminFloorPath(college.id, corridor.id)}
                                                                            onClick={handleSelection}
                                                                            className={({ isActive }) => `${styles.floorLink} ${isActive ? styles.activeFloor : ""}`}
                                                                        >
                                                                            <span>{corridor.name}</span>
                                                                        </NavLink>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
                <CustomerBanner />
            </div>
        </>
    );
};

export default Sidebar;
