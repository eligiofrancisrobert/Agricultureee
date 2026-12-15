
import { supabase } from "../connection.js";

const MOBILE_QUERY = '(max-width: 900px)';
const PROFILE_BUCKET = 'change-profile';
const PROFILE_SIGNED_URL_TTL = 3600;

/** Add the responsive sidebar drawer controls when the page has a sidebar. */
export function initSidebarMenu() {
    const sidebar = document.querySelector('.sidebar');

    if (!sidebar || document.querySelector('.menu-bar')) return;

    const media = window.matchMedia(MOBILE_QUERY);

    if (!sidebar.id) sidebar.id = 'app-sidebar';

    /* ---------- Menu bar ---------- */
    const bar = document.createElement('header');
    bar.className = 'menu-bar';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'menu-toggle';
    toggle.setAttribute('aria-controls', sidebar.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');

    for (let i = 0; i < 3; i += 1) {
        const line = document.createElement('span');
        line.className = 'menu-toggle-bar';
        toggle.append(line);
    }

    bar.append(toggle);

    const brand = sidebar.querySelector('.brand, .logo');

    if (brand) {
        const brandCopy = brand.cloneNode(true);

        brandCopy.removeAttribute('id');
        brandCopy.querySelectorAll('[id]').forEach(node => {
            node.removeAttribute('id');
        });

        bar.append(brandCopy);
    }

    /* ---------- Backdrop ---------- */
    const backdrop = document.createElement('div');
    backdrop.className = 'menu-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');

    document.body.prepend(bar);
    document.body.append(backdrop);
    document.documentElement.classList.add('has-menu-bar');

    /* ---------- Account controls ---------- */
    const topbar = document.querySelector('.topbar');
    const topbarRight = topbar?.querySelector('.topbar-right');
    const chip = topbarRight?.querySelector('.chip');

    function placeAccountControls() {
        if (!topbar || !topbarRight) return;

        if (media.matches) {
            bar.append(topbarRight);
            if (chip) topbar.append(chip);
        } else {
            topbar.append(topbarRight);
            if (chip) topbarRight.prepend(chip);
        }
    }

    placeAccountControls();
    media.addEventListener('change', placeAccountControls);

    /* ---------- Open / close ---------- */
    function setOpen(open) {
        const isOpen = Boolean(open) && media.matches;

        sidebar.classList.toggle('is-open', isOpen);
        backdrop.classList.toggle('is-visible', isOpen);
        document.body.classList.toggle('menu-open', isOpen);

        toggle.setAttribute('aria-expanded', String(isOpen));
        toggle.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
    }

    toggle.addEventListener('click', () => {
        setOpen(!sidebar.classList.contains('is-open'));
    });

    backdrop.addEventListener('click', () => setOpen(false));

    sidebar.addEventListener('click', event => {
        if (event.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && sidebar.classList.contains('is-open')) {
            setOpen(false);
            toggle.focus();
        }
    });

    window.addEventListener('hashchange', () => setOpen(false));
    media.addEventListener('change', () => setOpen(false));
}

/* =========================================================
   PROFILE AVATAR
   ========================================================= */

function getInitials(name, email) {
    const cleanName = String(name || '').trim();

    if (cleanName) {
        const parts = cleanName.split(/\s+/);

        if (parts.length > 1) {
            return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
        }

        return cleanName.slice(0, 2).toUpperCase();
    }

    return String(email || 'A').trim().charAt(0).toUpperCase();
}

function showInitials(avatar, initials) {
    avatar.replaceChildren();
    avatar.textContent = initials;
    avatar.dataset.avatarState = 'initials';
}

async function createProfileImageUrl(path) {
    const { data, error } = await supabase.storage
        .from(PROFILE_BUCKET)
        .createSignedUrl(path, PROFILE_SIGNED_URL_TTL);

    if (error) throw error;
    if (!data?.signedUrl) throw new Error('Signed URL was not returned.');

    return data.signedUrl;
}

async function loadAccountantProfileAvatar() {
    const avatar = document.getElementById('userInitial');
    const userName = document.getElementById('userName');

    if (!avatar) return;

    let initials = 'A';

    try {
        // Get the latest authenticated session.
        const { data: sessionData, error: sessionError } =
            await supabase.auth.refreshSession();

        if (sessionError) throw sessionError;

        let user = sessionData?.user;

        // Fallback if refreshing the session did not return a user.
        if (!user) {
            const { data, error } = await supabase.auth.getUser();

            if (error) throw error;
            user = data?.user;
        }

        if (!user) {
            showInitials(avatar, initials);
            return;
        }

        const metadata = user.user_metadata || {};

        const fullName =
            metadata.full_name ||
            metadata.name ||
            userName?.textContent?.trim() ||
            '';

        initials = getInitials(fullName, user.email);

        if (userName && fullName) {
            userName.textContent = fullName;
        }

        showInitials(avatar, initials);

        const avatarPath = metadata.avatar_path;

        if (!avatarPath) {
            console.info('No profile picture path found in user metadata.');
            return;
        }

        const signedUrl = await createProfileImageUrl(avatarPath);

        // Wait for the actual image to load before replacing initials.
        const image = new Image();

        image.alt = 'Profile picture';
        image.decoding = 'async';
        image.style.width = '100%';
        image.style.height = '100%';
        image.style.objectFit = 'cover';
        image.style.objectPosition = 'center 20%';
        image.style.borderRadius = '50%';

        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = () => reject(
                new Error('Profile picture could not be loaded.')
            );
            image.src = signedUrl;
        });

        avatar.replaceChildren(image);
        avatar.dataset.avatarState = 'image';

    } catch (error) {
        showInitials(avatar, initials);
        console.error('Accountant profile avatar loading failed:', error);
    }
}

/* =========================================================
   INITIALIZATION
   ========================================================= */

function start() {
    initSidebarMenu();
    loadAccountantProfileAvatar();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
    start();
}
